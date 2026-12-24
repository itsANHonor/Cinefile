import { Router, Request, Response } from 'express';
import { authMiddleware } from '../middleware/auth.middleware';
import { tmdbService } from '../services/tmdb.service';
import { coverScraperService } from '../services/cover-scraper.service';
import {
  getBulkArtworkJobMeta,
  startBulkArtworkBackfill,
} from '../services/bulk-artwork.service';
import {
  analyzeCoverImage,
  extractRectifiedSides,
} from '../services/packshot-analyzer.service';
import { extractSpineColors } from '../services/color.service';
import { parseBarcodeProduct } from '../services/barcode-parser.service';
import { jobTracker } from '../services/job-tracker.service';

const router = Router();

// All TMDb search/proxy endpoints require admin authentication
router.use(authMiddleware);

/**
 * GET /api/search/movies
 * Search for movies on TMDb
 */
router.get('/movies', async (req: Request, res: Response) => {
  try {
    const { q, page = '1' } = req.query;

    if (!q || typeof q !== 'string') {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }

    const pageNum = parseInt(page as string, 10);
    const results = await tmdbService.searchMovies(q, pageNum);

    res.json(results);
  } catch (error) {
    console.error('Error searching movies:', error);
    res.status(500).json({ error: 'Failed to search movies' });
  }
});

/**
 * GET /api/search/movies/:id
 * Get detailed information about a movie from TMDb
 */
router.get('/movies/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const movieId = parseInt(id, 10);

    if (isNaN(movieId)) {
      return res.status(400).json({ error: 'Invalid movie ID' });
    }

    const movieDetails = await tmdbService.getMovieDetails(movieId);

    // Enhance with helper methods
    const director = tmdbService.getDirector(movieDetails.credits);
    const cast = tmdbService.getTopCast(movieDetails.credits, 10);
    const posterUrl = tmdbService.getImageUrl(movieDetails.poster_path);

    res.json({
      ...movieDetails,
      director,
      cast,
      poster_url: posterUrl,
    });
  } catch (error) {
    console.error('Error fetching movie details:', error);
    res.status(500).json({ error: 'Failed to fetch movie details' });
  }
});

/**
 * GET /api/search/movies/:id/posters
 * Get posters for a movie from TMDb
 */
router.get('/movies/:id/posters', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const movieId = parseInt(id, 10);

    if (isNaN(movieId)) {
      return res.status(400).json({ error: 'Invalid movie ID' });
    }

    const posters = await tmdbService.getMovieImages(movieId);
    res.json(posters);
  } catch (error) {
    console.error('Error fetching movie posters:', error);
    res.status(500).json({ error: 'Failed to fetch movie posters' });
  }
});

/**
 * POST /api/search/bulk-movies
 * Search for multiple movies on TMDb with retry logic and rate limiting
 */
router.post('/bulk-movies', async (req: Request, res: Response) => {
  try {
    const { titles } = req.body;

    if (!titles || !Array.isArray(titles)) {
      return res.status(400).json({ error: 'titles must be an array of strings' });
    }

    if (titles.length === 0) {
      return res.status(400).json({ error: 'At least one title is required' });
    }

    if (titles.length > 200) {
      return res.status(400).json({ error: 'Maximum 200 titles allowed per request' });
    }

    // Process searches in batches to respect rate limits
    // Batch size: process 5 at a time to avoid overwhelming the API
    const BATCH_SIZE = 5;
    const results: Array<{ status: 'fulfilled' | 'rejected'; value?: any; reason?: any }> = [];
    const failedSearches: Array<{ index: number; title: string; error: string; isApiError: boolean }> = [];

    console.log(`[BulkSearch] Starting search for ${titles.length} titles in batches of ${BATCH_SIZE}`);

    // First pass: process all titles in batches
    for (let i = 0; i < titles.length; i += BATCH_SIZE) {
      const batch = titles.slice(i, Math.min(i + BATCH_SIZE, titles.length));
      
      const batchResults = await Promise.allSettled(
        batch.map(async (title: string, batchIndex: number) => {
          const actualIndex = i + batchIndex;
          
          if (typeof title !== 'string' || !title.trim()) {
            throw new Error('Invalid title');
          }
          
          try {
            const searchResults = await tmdbService.searchMovies(title.trim());
            
            // If no results, try searching with common variations
            if (searchResults.results.length === 0) {
              // Try without common prefixes/suffixes
              const variations = [
                title.trim().replace(/^(the|a|an)\s+/i, ''),
                title.trim().replace(/\s+(the|a|an)$/i, ''),
              ].filter(v => v !== title.trim() && v.length > 0);
              
              for (const variation of variations) {
                try {
                  const altResults = await tmdbService.searchMovies(variation);
                  if (altResults.results.length > 0) {
                    searchResults.results = altResults.results;
                    break;
                  }
                } catch {
                  // Continue to next variation
                }
              }
            }
            
            // Fetch detailed information for each match (limit to top 5 to reduce API calls)
            const topMatches = searchResults.results.slice(0, 5);
            const detailedMatches = await Promise.allSettled(
              topMatches.map(async (movie) => {
                try {
                  const details = await tmdbService.getMovieDetails(movie.id);
                  const director = tmdbService.getDirector(details.credits);
                  const cast = tmdbService.getTopCast(details.credits, 10);
                  const posterUrl = tmdbService.getImageUrl(details.poster_path);
                  
                  return {
                    ...details,
                    director,
                    cast,
                    poster_url: posterUrl,
                  };
                } catch (error) {
                  // If detailed fetch fails, return basic movie info
                  console.warn(`Failed to fetch details for movie ${movie.id}:`, error);
                  return movie;
                }
              })
            );
            
            const successfulMatches = detailedMatches
              .filter((result) => result.status === 'fulfilled')
              .map((result) => result.value);
            
            return {
              originalTitle: title.trim(),
              matches: successfulMatches,
              selectedMatch: successfulMatches[0] || null,
            };
          } catch (error: any) {
            // Distinguish between API errors and no matches
            const errorMessage = error.message || 'Unknown error';
            const isApiError = errorMessage.includes('Failed to search') || 
                              errorMessage.includes('Rate limited') ||
                              errorMessage.includes('429') ||
                              errorMessage.includes('timeout') ||
                              errorMessage.includes('network');
            
            throw {
              isApiError,
              message: isApiError ? 'API request failed - will retry' : 'No matches found',
              originalError: errorMessage,
            };
          }
        })
      );

      // Collect results and track failures
      batchResults.forEach((result, batchIndex) => {
        const actualIndex = i + batchIndex;
        results[actualIndex] = result;
        
        if (result.status === 'rejected') {
          const error = result.reason;
          failedSearches.push({
            index: actualIndex,
            title: titles[actualIndex],
            error: error.isApiError ? error.originalError : error.message || 'No matches found',
            isApiError: error.isApiError || false,
          });
        }
      });

      // Small delay between batches to help with rate limiting
      if (i + BATCH_SIZE < titles.length) {
        await new Promise(resolve => setTimeout(resolve, 100));
      }
    }

    // Second pass: retry failed searches that were API errors
    const apiFailures = failedSearches.filter(f => f.isApiError);

    if (apiFailures.length > 0) {
      console.log(`[BulkSearch] Retrying ${apiFailures.length} failed API requests...`);
      
      // Wait a bit before retry pass to let rate limits reset
      await new Promise(resolve => setTimeout(resolve, 2000));
      
      for (const failure of apiFailures) {
        const title = failure.title;
        
        try {
          const searchResults = await tmdbService.searchMovies(title.trim());
          
          // Try variations if no results
          if (searchResults.results.length === 0) {
            const variations = [
              title.trim().replace(/^(the|a|an)\s+/i, ''),
              title.trim().replace(/\s+(the|a|an)$/i, ''),
            ].filter(v => v !== title.trim() && v.length > 0);
            
            for (const variation of variations) {
              try {
                const altResults = await tmdbService.searchMovies(variation);
                if (altResults.results.length > 0) {
                  searchResults.results = altResults.results;
                  break;
                }
              } catch {
                // Continue to next variation
              }
            }
          }
          
          const topMatches = searchResults.results.slice(0, 5);
          const detailedMatches = await Promise.allSettled(
            topMatches.map(async (movie) => {
              try {
                const details = await tmdbService.getMovieDetails(movie.id);
                const director = tmdbService.getDirector(details.credits);
                const cast = tmdbService.getTopCast(details.credits, 10);
                const posterUrl = tmdbService.getImageUrl(details.poster_path);
                
                return {
                  ...details,
                  director,
                  cast,
                  poster_url: posterUrl,
                };
              } catch (error) {
                console.warn(`Failed to fetch details for movie ${movie.id}:`, error);
                return movie;
              }
            })
          );
          
          const successfulMatches = detailedMatches
            .filter((result) => result.status === 'fulfilled')
            .map((result) => result.value);
          
          // Update the result
          results[failure.index] = {
            status: 'fulfilled',
            value: {
              originalTitle: title.trim(),
              matches: successfulMatches,
              selectedMatch: successfulMatches[0] || null,
            },
          };
          
          // Remove from failures list
          const failureIndex = failedSearches.findIndex(f => f.index === failure.index);
          if (failureIndex >= 0) {
            failedSearches.splice(failureIndex, 1);
          }
          
          console.log(`[BulkSearch] Successfully retried "${title}"`);
        } catch (error: any) {
          // Still failed after retry - keep as failure
          console.warn(`[BulkSearch] Retry failed for "${title}":`, error);
        }
      }
    }

    // Build final results
    const matched: any[] = [];
    const unmatched: any[] = [];

    results.forEach((result, index) => {
      if (result.status === 'fulfilled' && result.value.matches.length > 0) {
        matched.push(result.value);
      } else {
        const failure = failedSearches.find(f => f.index === index);
        unmatched.push({
          originalTitle: titles[index],
          error: failure?.error || 
                 (result.status === 'rejected' 
                   ? (result.reason?.message || result.reason?.originalError || 'No matches found')
                   : 'No matches found'),
          wasRetried: failure?.isApiError || false,
        });
      }
    });

    console.log(`[BulkSearch] Completed: ${matched.length} matched, ${unmatched.length} unmatched, ${apiFailures.length} retried`);

    res.json({
      matched,
      unmatched,
      summary: {
        total: titles.length,
        matched: matched.length,
        unmatched: unmatched.length,
        retried: apiFailures.length,
      },
    });
  } catch (error) {
    console.error('Error in bulk movie search:', error);
    res.status(500).json({ error: 'Failed to search movies' });
  }
});

/**
 * GET /api/search/movies/:id/collections
 * Get collections that a movie belongs to
 */
router.get('/movies/:id/collections', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const movieId = parseInt(id, 10);

    if (isNaN(movieId)) {
      return res.status(400).json({ error: 'Invalid movie ID' });
    }

    const collection = await tmdbService.getMovieCollections(movieId);

    res.json(collection);
  } catch (error) {
    console.error('Error fetching movie collections:', error);
    res.status(500).json({ error: 'Failed to fetch movie collections' });
  }
});

/**
 * GET /api/search/collections
 * Search for TMDb movie collections by query
 */
router.get('/collections', async (req: Request, res: Response) => {
  try {
    const { q, page = '1' } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }

    const pageNum = parseInt(page as string, 10) || 1;
    const results = await tmdbService.searchCollections(q.trim(), pageNum);
    res.json(results);
  } catch (error) {
    console.error('Error searching collections:', error);
    res.status(500).json({ error: 'Failed to search collections' });
  }
});

/**
 * GET /api/search/collections/:id
 * Get collection details including all movies
 */
router.get('/collections/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const collectionId = parseInt(id, 10);

    if (isNaN(collectionId)) {
      return res.status(400).json({ error: 'Invalid collection ID' });
    }

    const collectionDetails = await tmdbService.getCollectionDetails(collectionId);

    res.json(collectionDetails);
  } catch (error) {
    console.error('Error fetching collection details:', error);
    res.status(500).json({ error: 'Failed to fetch collection details' });
  }
});

// =============================================
// TV Show Search Endpoints
// =============================================

/**
 * GET /api/search/tv
 * Search for TV shows on TMDb
 */
router.get('/tv', async (req: Request, res: Response) => {
  try {
    const { q, page = '1' } = req.query;

    if (!q || typeof q !== 'string') {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }

    const pageNum = parseInt(page as string, 10);
    const results = await tmdbService.searchTV(q, pageNum);

    res.json(results);
  } catch (error) {
    console.error('Error searching TV shows:', error);
    res.status(500).json({ error: 'Failed to search TV shows' });
  }
});

/**
 * GET /api/search/tv/:id
 * Get detailed information about a TV show from TMDb
 */
router.get('/tv/:id', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const tvId = parseInt(id, 10);

    if (isNaN(tvId)) {
      return res.status(400).json({ error: 'Invalid TV show ID' });
    }

    const tvDetails = await tmdbService.getTVDetails(tvId);

    const creators = tmdbService.getCreators(tvDetails.created_by);
    const cast = tmdbService.getTVTopCast(tvDetails.credits, 10);
    const posterUrl = tmdbService.getImageUrl(tvDetails.poster_path);

    res.json({
      ...tvDetails,
      creators,
      cast,
      poster_url: posterUrl,
    });
  } catch (error) {
    console.error('Error fetching TV show details:', error);
    res.status(500).json({ error: 'Failed to fetch TV show details' });
  }
});

/**
 * GET /api/search/tv/:id/season/:seasonNumber
 * Get details for a specific TV season
 */
router.get('/tv/:id/season/:seasonNumber', async (req: Request, res: Response) => {
  try {
    const { id, seasonNumber } = req.params;
    const tvId = parseInt(id, 10);
    const seasonNum = parseInt(seasonNumber, 10);

    if (isNaN(tvId)) {
      return res.status(400).json({ error: 'Invalid TV show ID' });
    }
    if (isNaN(seasonNum)) {
      return res.status(400).json({ error: 'Invalid season number' });
    }

    const seasonDetails = await tmdbService.getTVSeasonDetails(tvId, seasonNum);
    res.json(seasonDetails);
  } catch (error) {
    console.error('Error fetching TV season details:', error);
    res.status(500).json({ error: 'Failed to fetch TV season details' });
  }
});

/**
 * GET /api/search/tv/:id/posters
 * Get posters for a TV show from TMDb
 */
router.get('/tv/:id/posters', async (req: Request, res: Response) => {
  try {
    const { id } = req.params;
    const tvId = parseInt(id, 10);

    if (isNaN(tvId)) {
      return res.status(400).json({ error: 'Invalid TV show ID' });
    }

    const posters = await tmdbService.getTVImages(tvId);
    res.json(posters);
  } catch (error) {
    console.error('Error fetching TV show posters:', error);
    res.status(500).json({ error: 'Failed to fetch TV show posters' });
  }
});

/**
 * GET /api/search/tv/:id/season/:seasonNumber/posters
 * Get posters for a specific TV season from TMDb
 */
router.get('/tv/:id/season/:seasonNumber/posters', async (req: Request, res: Response) => {
  try {
    const { id, seasonNumber } = req.params;
    const tvId = parseInt(id, 10);
    const seasonNum = parseInt(seasonNumber, 10);

    if (isNaN(tvId) || isNaN(seasonNum)) {
      return res.status(400).json({ error: 'Invalid TV show ID or season number' });
    }

    const posters = await tmdbService.getTVSeasonImages(tvId, seasonNum);
    res.json(posters);
  } catch (error) {
    console.error('Error fetching TV season posters:', error);
    res.status(500).json({ error: 'Failed to fetch TV season posters' });
  }
});

// =============================================
// Box Art / Cover Scraper Endpoints
// =============================================

/**
 * GET /api/search/covers
 * Search for physical media box art across Amazon and Blu-ray.com
 */
router.get('/covers', async (req: Request, res: Response) => {
  try {
    const { q, sources } = req.query;

    if (!q || typeof q !== 'string' || !q.trim()) {
      return res.status(400).json({ error: 'Query parameter "q" is required' });
    }

    let parsedSources: Array<'amazon' | 'bluray'> = ['amazon', 'bluray'];
    if (typeof sources === 'string' && sources.trim()) {
      const valid = sources
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter((s): s is 'amazon' | 'bluray' => s === 'amazon' || s === 'bluray');
      if (valid.length > 0) {
        parsedSources = valid;
      }
    }

    const result = await coverScraperService.searchCovers(q.trim(), parsedSources);
    res.json(result);
  } catch (error) {
    console.error('Error searching covers:', error);
    res.status(500).json({ error: 'Failed to search cover art' });
  }
});

/**
 * POST /api/search/covers/from-url
 * Extract high-resolution cover candidates from an Amazon product URL, Blu-ray.com URL, ASIN, or direct image URL
 */
router.post('/covers/from-url', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;

    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'URL or ASIN is required' });
    }

    const results = await coverScraperService.extractCoversFromUrl(url.trim());
    res.json({ results });
  } catch (error: any) {
    console.error('Error extracting cover from URL:', error);
    res.status(400).json({ error: error.message || 'Failed to extract cover art from URL' });
  }
});

/**
 * POST /api/search/covers/download
 * Download a remote cover image, validate & process with sharp, and save locally to /uploads
 */
router.post('/covers/download', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;

    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'Image URL is required' });
    }

    const saved = await coverScraperService.downloadCoverToUploads(url.trim());
    res.json(saved);
  } catch (error: any) {
    console.error('Error downloading remote cover:', error);
    res.status(400).json({ error: error.message || 'Failed to download cover image' });
  }
});

/**
 * POST /api/search/covers/release-bundle
 * Extract multi-side package artwork bundle (Front, Back, Spine, Slipcover, etc.)
 */
router.post('/covers/release-bundle', async (req: Request, res: Response) => {
  try {
    const { url } = req.body;
    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'Release URL or ASIN is required' });
    }
    const bundle = await coverScraperService.extractReleaseBundle(url.trim());
    res.json(bundle);
  } catch (error: any) {
    console.error('Error extracting release cover bundle:', error);
    res.status(400).json({ error: error.message || 'Failed to extract release bundle' });
  }
});

/**
 * POST /api/search/covers/parse-release
 * Given a scraped physical release (title, subtitle, productUrl, asin, source),
 * parse clean formats/edition tags via barcode-parser and look up top TMDb movie/TV matches
 * so the "Search for items" Add flow can pre-populate a complete physical item.
 */
router.post('/covers/parse-release', async (req: Request, res: Response) => {
  try {
    const { title, subtitle, productUrl, asin, source } = req.body || {};
    if (!title || typeof title !== 'string' || !title.trim()) {
      return res.status(400).json({ error: 'title is required' });
    }

    const combinedTitle = [title.trim(), typeof subtitle === 'string' ? subtitle.trim() : '']
      .filter(Boolean)
      .join(' ');
    const parsed = parseBarcodeProduct({ title: combinedTitle });

    const query = parsed.cleanedQuery || title.trim();
    const tmdbMatches: Array<{
      id: number;
      title: string;
      media_type: 'movie' | 'tv';
      release_date: string;
      poster_url: string | null;
      overview: string;
      vote_average: number;
    }> = [];

    try {
      if (parsed.mediaTypeHint === 'tv') {
        const tvRes = await tmdbService.searchTV(query, 1);
        for (const tv of (tvRes.results || []).slice(0, 5)) {
          tmdbMatches.push({
            id: tv.id,
            title: tv.name,
            media_type: 'tv',
            release_date: tv.first_air_date || '',
            poster_url: tmdbService.getImageUrl(tv.poster_path),
            overview: tv.overview || '',
            vote_average: tv.vote_average || 0,
          });
        }
      } else {
        const movieRes = await tmdbService.searchMovies(query, 1);
        for (const m of (movieRes.results || []).slice(0, 5)) {
          tmdbMatches.push({
            id: m.id,
            title: m.title,
            media_type: 'movie',
            release_date: m.release_date || '',
            poster_url: tmdbService.getImageUrl(m.poster_path),
            overview: m.overview || '',
            vote_average: m.vote_average || 0,
          });
        }
      }
    } catch {
      // Non-fatal: user can still refine or pick manually
    }

    res.json({
      parsed,
      tmdbMatches,
      storeLink:
        typeof productUrl === 'string' && productUrl.trim()
          ? {
              label:
                source === 'amazon'
                  ? 'Amazon'
                  : source === 'bluray'
                    ? 'Blu-ray.com'
                    : 'Store',
              url: productUrl.trim(),
            }
          : null,
      asin: typeof asin === 'string' && asin.trim() ? asin.trim().toUpperCase() : null,
    });
  } catch (error: any) {
    console.error('Error parsing physical release:', error);
    res.status(500).json({ error: error.message || 'Failed to parse release' });
  }
});

/**
 * POST /api/search/covers/analyze
 * Analyze a local or remote cover image using local CV to detect 3D angled packshots,
 * flat full-wrap scans, floor reflections, and baked-in Blu-ray/4K top headers.
 */
router.post('/covers/analyze', async (req: Request, res: Response) => {
  try {
    const { url } = req.body || {};
    if (!url || typeof url !== 'string' || !url.trim()) {
      return res.status(400).json({ error: 'Image URL is required' });
    }
    const analysis = await analyzeCoverImage(url.trim());
    res.json(analysis);
  } catch (error: any) {
    console.error('Error analyzing cover image:', error);
    res.status(400).json({ error: error.message || 'Failed to analyze cover image' });
  }
});

/**
 * POST /api/search/covers/extract-sides
 * Rectify one or more user-confirmed face quads from a full-resolution cover image
 * using server-side projective homography and save them locally to /uploads.
 */
router.post('/covers/extract-sides', async (req: Request, res: Response) => {
  try {
    const { sourceUrl, faces, itemName } = req.body || {};
    if (!sourceUrl || typeof sourceUrl !== 'string' || !sourceUrl.trim()) {
      return res.status(400).json({ error: 'sourceUrl is required' });
    }
    if (!Array.isArray(faces) || faces.length === 0) {
      return res.status(400).json({ error: 'faces must be a non-empty array' });
    }
    const images = await extractRectifiedSides(sourceUrl.trim(), faces);
    let spineColors: { dominant: string; accent: string } | null = null;
    const front = images.find((img) => img.label.toLowerCase() === 'front');
    if (front) {
      try {
        spineColors = await extractSpineColors(front.url, typeof itemName === 'string' ? itemName : 'Item');
      } catch {
        spineColors = null;
      }
    }
    res.json({ images, spineColors });
  } catch (error: any) {
    console.error('Error extracting rectified cover sides:', error);
    res.status(400).json({ error: error.message || 'Failed to extract cover sides' });
  }
});

/**
 * POST /api/search/covers/download-bundle
 * Download multiple selected package-art sides in parallel and pre-warm shelf thumbnails.
 */
router.post('/covers/download-bundle', async (req: Request, res: Response) => {
  try {
    const { images } = req.body;
    if (!Array.isArray(images) || images.length === 0) {
      return res.status(400).json({ error: 'images must be a non-empty array' });
    }
    const valid = images.filter(
      (img: any) => typeof img?.url === 'string' && img.url.trim().length > 0
    );
    if (valid.length === 0) {
      return res.status(400).json({ error: 'No valid image URLs provided' });
    }
    const saved = await coverScraperService.downloadCoverBundle(valid);
    res.json({ images: saved });
  } catch (error: any) {
    console.error('Error downloading cover bundle:', error);
    res.status(400).json({ error: error.message || 'Failed to download cover bundle' });
  }
});

/**
 * POST /api/search/covers/bulk-backfill
 * Start a throttled, non-destructive bulk package-art backfill job.
 */
router.post('/covers/bulk-backfill', async (req: Request, res: Response) => {
  try {
    const { itemIds, delayMs } = req.body || {};
    const parsedIds = Array.isArray(itemIds)
      ? itemIds.map(Number).filter((n) => Number.isInteger(n) && n > 0)
      : undefined;
    const result = await startBulkArtworkBackfill({
      itemIds: parsedIds,
      delayMs: typeof delayMs === 'number' ? delayMs : undefined,
    });
    res.json(result);
  } catch (error: any) {
    console.error('Error starting bulk artwork backfill:', error);
    res.status(500).json({ error: error.message || 'Failed to start artwork backfill' });
  }
});

router.get('/covers/bulk-backfill/:jobId', (req: Request, res: Response) => {
  const state = jobTracker.getJob(req.params.jobId);
  if (!state) return res.status(404).json({ error: 'Job not found' });
  const meta = getBulkArtworkJobMeta(req.params.jobId);
  res.json({ ...state, meta: meta || null });
});

router.post('/covers/bulk-backfill/:jobId/cancel', (req: Request, res: Response) => {
  const cancelled = jobTracker.cancelJob(req.params.jobId);
  res.json({ cancelled });
});

export default router;

