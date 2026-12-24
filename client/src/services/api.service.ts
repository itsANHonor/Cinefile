import axios, { AxiosInstance } from 'axios';
import {
  Media,
  CollectionMedia,
  CreateMediaDto,
  UpdateMediaDto,
  PhysicalItem,
  CreatePhysicalItemDto,
  UpdatePhysicalItemDto,
  TMDbSearchResponse,
  TMDbMovieDetails,
  TMDbTVSearchResponse,
  TMDbTVShowDetails,
  Settings,
  AuthResponse,
  FilterOptions,
  Series,
  BulkSearchResponse,
  BulkPhysicalItemDto,
  BulkCreatePhysicalItemsResponse,
  CollectionStatistics,
  CollectionDashboardStatistics,
  PeopleExplorerResponse,
  CollectionFacets,
  PhysicalLibrary,
  ShelfGroup,
  Shelf,
  ShelfPlacement,
  CreateShelfGroupDto,
  UpdateShelfGroupDto,
  CreateShelfDto,
  BulkCreateShelvesDto,
  UpdateShelfDto,
  ApplySortPreview,
  ShelfOrganization,
  ShelfOrganizationBlock,
  OrganizationPreview,
  ShelvingQueuePlan,
  ShelfPhoto,
  LetterboxdStatusResponse,
  LetterboxdSyncSummary,
  LetterboxdCacheItem,
  CoverCandidate,
  CoverSearchResponse,
  CoverAnalysisResult,
  ExtractedCoverSide,
  HistoryCategory,
  HistoryFeedResponse,
  BarcodeQuotaStatus,
  BarcodeOwnedMatch,
  BarcodeLookupJob,
  TMDbCollectionSearchResult,
} from '../types';

class ApiService {
  private api: AxiosInstance;
  private token: string | null = null;

  constructor() {
    this.api = axios.create({
      baseURL: '/api',
      headers: {
        'Content-Type': 'application/json',
      },
    });

    // Load token from localStorage
    this.token = localStorage.getItem('auth_token');
    if (this.token) {
      this.setAuthToken(this.token);
    }
  }

  // Auth methods
  setAuthToken(token: string) {
    this.token = token;
    this.api.defaults.headers.common['Authorization'] = `Bearer ${token}`;
    localStorage.setItem('auth_token', token);
  }

  clearAuthToken() {
    this.token = null;
    delete this.api.defaults.headers.common['Authorization'];
    localStorage.removeItem('auth_token');
  }

  async login(password: string): Promise<AuthResponse> {
    const response = await this.api.post<AuthResponse>('/auth/login', { password });
    if (response.data.success) {
      this.setAuthToken(response.data.token);
    }
    return response.data;
  }

  async verifyAuth(): Promise<boolean> {
    try {
      await this.api.get('/auth/verify');
      return true;
    } catch {
      return false;
    }
  }

  async logout(): Promise<void> {
    try {
      if (this.token) {
        await this.api.post('/auth/logout');
      }
    } catch {
      // Still drop local credentials if the server is unreachable or the session was already invalid.
    } finally {
      this.clearAuthToken();
    }
  }

  // Media methods
  async getMedia(filters?: Partial<FilterOptions>): Promise<{ items: Media[]; pagination: any }> {
    const params: any = {};
    if (filters) {
      if (filters.sort_by) params.sort_by = filters.sort_by;
      if (filters.sort_order) params.sort_order = filters.sort_order;
      if (filters.search) params.search = filters.search;
      if (filters.page) params.page = filters.page;
      if (filters.limit) params.limit = filters.limit;
      if (filters.media_type && filters.media_type !== 'all') params.media_type = filters.media_type;
    }
    const response = await this.api.get<{ items: Media[]; pagination: any }>('/media', { params });
    return response.data;
  }

  async getCollectionMedia(
    filterOptions?: FilterOptions
  ): Promise<{ items: CollectionMedia[]; pagination: any }> {
    const params: any = {};
    if (filterOptions) {
      if (filterOptions.format) {
        params.format = Array.isArray(filterOptions.format)
          ? filterOptions.format.join(',')
          : filterOptions.format;
      }
      if (filterOptions.genres && filterOptions.genres.length > 0) {
        params.genres = filterOptions.genres.join(',');
      }
      if (filterOptions.decades && filterOptions.decades.length > 0) {
        params.decades = filterOptions.decades.join(',');
      }
      if (filterOptions.editions && filterOptions.editions.length > 0) {
        params.editions = filterOptions.editions.join(',');
      }
      if (filterOptions.versions && filterOptions.versions.length > 0) {
        params.versions = filterOptions.versions.join(',');
      }
      if (filterOptions.series && filterOptions.series.length > 0) {
        params.series = filterOptions.series.join(',');
      }
      if (filterOptions.ratings && filterOptions.ratings.length > 0) {
        params.rating = filterOptions.ratings.join(',');
      }
      if (filterOptions.director) params.director = filterOptions.director;
      if (filterOptions.actor) params.actor = filterOptions.actor;
      if (filterOptions.media_type && filterOptions.media_type !== 'all') {
        params.media_type = filterOptions.media_type;
      }
      if (filterOptions.archived) params.archived = 'true';
      if (filterOptions.sort_by) params.sort_by = filterOptions.sort_by;
      if (filterOptions.sort_order) params.sort_order = filterOptions.sort_order;
      if (filterOptions.search) params.search = filterOptions.search;
      if (filterOptions.page) params.page = filterOptions.page;
      if (filterOptions.limit) params.limit = filterOptions.limit;
    }
    const response = await this.api.get<{ items: CollectionMedia[]; pagination: any }>(
      '/media/collection',
      { params }
    );
    return response.data;
  }

  async getMediaById(id: number): Promise<Media> {
    const response = await this.api.get<Media>(`/media/${id}`);
    return response.data;
  }

  async createMedia(data: CreateMediaDto): Promise<Media> {
    const response = await this.api.post<Media>('/media', data);
    return response.data;
  }

  async updateMedia(id: number, data: UpdateMediaDto): Promise<Media> {
    const response = await this.api.put<Media>(`/media/${id}`, data);
    return response.data;
  }

  async deleteMedia(id: number): Promise<void> {
    await this.api.delete(`/media/${id}`);
  }

  async refreshMediaFromTMDB(id: number): Promise<{ current: any; tmdb: any; tmdb_id: number }> {
    const response = await this.api.post(`/media/${id}/refresh-tmdb`);
    return response.data;
  }

  async updateMediaFromTMDB(id: number, fields: string[]): Promise<Media> {
    const response = await this.api.put(`/media/${id}/update-from-tmdb`, { fields });
    return response.data;
  }

  async uploadImage(file: File): Promise<{ url: string; filename: string }> {
    const formData = new FormData();
    formData.append('image', file);

    const response = await this.api.post<{ url: string; filename: string }>(
      '/media/upload',
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      }
    );
    return response.data;
  }

  // TMDb search methods
  async searchMovies(query: string, page: number = 1): Promise<TMDbSearchResponse> {
    const response = await this.api.get<TMDbSearchResponse>('/search/movies', {
      params: { q: query, page },
    });
    return response.data;
  }

  async getMovieDetails(tmdbId: number): Promise<TMDbMovieDetails> {
    const response = await this.api.get<TMDbMovieDetails>(`/search/movies/${tmdbId}`);
    return response.data;
  }

  async getMoviePosters(tmdbId: number): Promise<string[]> {
    const response = await this.api.get<string[]>(`/search/movies/${tmdbId}/posters`);
    return response.data;
  }

  async getTMDbCollections(tmdbId: number): Promise<any> {
    const response = await this.api.get(`/search/movies/${tmdbId}/collections`);
    return response.data;
  }

  async getCollectionDetails(collectionId: number): Promise<any> {
    const response = await this.api.get(`/search/collections/${collectionId}`);
    return response.data;
  }

  // TMDb TV search methods
  async searchTV(query: string, page: number = 1): Promise<TMDbTVSearchResponse> {
    const response = await this.api.get<TMDbTVSearchResponse>('/search/tv', {
      params: { q: query, page },
    });
    return response.data;
  }

  async getTVDetails(tvId: number): Promise<TMDbTVShowDetails> {
    const response = await this.api.get<TMDbTVShowDetails>(`/search/tv/${tvId}`);
    return response.data;
  }

  async getTVSeasonDetails(tvId: number, seasonNumber: number): Promise<any> {
    const response = await this.api.get(`/search/tv/${tvId}/season/${seasonNumber}`);
    return response.data;
  }

  async getTVPosters(tvId: number): Promise<string[]> {
    const response = await this.api.get<string[]>(`/search/tv/${tvId}/posters`);
    return response.data;
  }

  async getTVSeasonPosters(tvId: number, seasonNumber: number): Promise<string[]> {
    const response = await this.api.get<string[]>(`/search/tv/${tvId}/season/${seasonNumber}/posters`);
    return response.data;
  }

  // Cover Art Scraper methods (Amazon / Blu-ray.com / Direct URL)
  async searchCovers(
    query: string,
    sources: Array<'amazon' | 'bluray'> = ['amazon', 'bluray']
  ): Promise<CoverSearchResponse> {
    const response = await this.api.get<CoverSearchResponse>('/search/covers', {
      params: { q: query, sources: sources.join(',') },
    });
    return response.data;
  }

  async extractCoversFromUrl(url: string): Promise<{ results: CoverCandidate[] }> {
    const response = await this.api.post<{ results: CoverCandidate[] }>('/search/covers/from-url', {
      url,
    });
    return response.data;
  }

  async downloadRemoteCover(url: string): Promise<{
    url: string;
    filename: string;
    width?: number;
    height?: number;
  }> {
    const response = await this.api.post<{
      url: string;
      filename: string;
      width?: number;
      height?: number;
    }>('/search/covers/download', { url });
    return response.data;
  }

  async extractReleaseBundle(url: string): Promise<{
    source: string;
    releaseUrl: string;
    title: string;
    packagingHints: string[];
    images: Array<{
      url: string;
      thumbnailUrl: string;
      suggestedLabel: string;
      variant: string;
      detectedArchetype?: string;
      classificationReason?: string;
    }>;
  }> {
    const response = await this.api.post('/search/covers/release-bundle', { url });
    return response.data;
  }

  async parsePhysicalRelease(params: {
    title: string;
    subtitle?: string;
    productUrl?: string;
    asin?: string;
    source?: string;
  }): Promise<{
    parsed: {
      cleanedQuery: string;
      suggestedItemName: string;
      suggestedFormats: string[];
      suggestedEditionTags: string[];
      mediaTypeHint: 'movie' | 'tv';
      isLikelyBoxSet: boolean;
      yearHint: number | null;
    };
    tmdbMatches: Array<{
      id: number;
      title: string;
      media_type: 'movie' | 'tv';
      release_date: string;
      poster_url: string | null;
      overview: string;
      vote_average: number;
    }>;
    storeLink: { label: string; url: string } | null;
    asin: string | null;
  }> {
    const response = await this.api.post('/search/covers/parse-release', params);
    return response.data;
  }

  async analyzeCover(url: string): Promise<CoverAnalysisResult> {
    const response = await this.api.post<CoverAnalysisResult>('/search/covers/analyze', { url });
    return response.data;
  }

  async extractCoverSides(params: {
    sourceUrl: string;
    faces: Array<{
      label: string;
      corners: Array<{ x: number; y: number }>;
      cropTopRatio?: number;
    }>;
    itemName?: string;
  }): Promise<{
    images: ExtractedCoverSide[];
    spineColors: { dominant: string; accent: string } | null;
  }> {
    const response = await this.api.post('/search/covers/extract-sides', params);
    return response.data;
  }

  async downloadCoverBundle(images: Array<{ url: string; label?: string }>): Promise<{
    images: Array<{ url: string; label: string; filename: string; width?: number; height?: number }>;
  }> {
    const response = await this.api.post('/search/covers/download-bundle', { images });
    return response.data;
  }

  async startBulkArtworkBackfill(options?: { itemIds?: number[]; delayMs?: number }): Promise<{
    jobId: string;
    total: number;
  }> {
    const response = await this.api.post('/search/covers/bulk-backfill', options || {});
    return response.data;
  }

  async getBulkArtworkBackfillStatus(jobId: string): Promise<any> {
    const response = await this.api.get(`/search/covers/bulk-backfill/${jobId}`);
    return response.data;
  }

  async cancelBulkArtworkBackfill(jobId: string): Promise<{ cancelled: boolean }> {
    const response = await this.api.post(`/search/covers/bulk-backfill/${jobId}/cancel`);
    return response.data;
  }

  // Physical Items methods
  async getPhysicalItems(filterOptions?: FilterOptions): Promise<{ items: PhysicalItem[]; matchingIds?: number[]; pagination: any }> {
    const params: any = {};
    if (filterOptions) {
      if (filterOptions.format) {
        // Handle both single format and array of formats
        if (Array.isArray(filterOptions.format)) {
          params.format = filterOptions.format.join(',');
        } else {
          params.format = filterOptions.format;
        }
      }
      if (filterOptions.genres && filterOptions.genres.length > 0) {
        params.genres = filterOptions.genres.join(',');
      }
      if (filterOptions.decades && filterOptions.decades.length > 0) {
        params.decades = filterOptions.decades.join(',');
      }
      if (filterOptions.editions && filterOptions.editions.length > 0) {
        params.editions = filterOptions.editions.join(',');
      }
      if (filterOptions.versions && filterOptions.versions.length > 0) {
        params.versions = filterOptions.versions.join(',');
      }
      if (filterOptions.case_types && filterOptions.case_types.length > 0) {
        params.case_types = filterOptions.case_types.join(',');
      }
      if (filterOptions.has_slipcover !== undefined) {
        params.has_slipcover = String(filterOptions.has_slipcover);
      }
      if ((filterOptions as any).case_type_status) {
        params.case_type_status = (filterOptions as any).case_type_status;
      }
      if (filterOptions.series && filterOptions.series.length > 0) {
        params.series = filterOptions.series.join(',');
      }
      if (filterOptions.ratings && filterOptions.ratings.length > 0) {
        params.rating = filterOptions.ratings.join(',');
      }
      if (filterOptions.director) params.director = filterOptions.director;
      if (filterOptions.actor) params.actor = filterOptions.actor;
      if (filterOptions.media_type && filterOptions.media_type !== 'all') params.media_type = filterOptions.media_type;
      if (filterOptions.archived) params.archived = 'true';
      if (filterOptions.sort_by) params.sort_by = filterOptions.sort_by;
      if (filterOptions.sort_order) params.sort_order = filterOptions.sort_order;
      if (filterOptions.search) params.search = filterOptions.search;
      if (filterOptions.page) params.page = filterOptions.page;
      if (filterOptions.limit) params.limit = filterOptions.limit;
    }
    const response = await this.api.get<{ items: PhysicalItem[]; matchingIds?: number[]; pagination: any }>('/physical-items', { params });
    return response.data;
  }

  async getPhysicalItemById(id: number): Promise<PhysicalItem> {
    const response = await this.api.get<PhysicalItem>(`/physical-items/${id}`);
    return response.data;
  }

  async createPhysicalItem(data: CreatePhysicalItemDto): Promise<PhysicalItem> {
    const response = await this.api.post<PhysicalItem>('/physical-items', data);
    return response.data;
  }

  async updatePhysicalItem(id: number, data: UpdatePhysicalItemDto): Promise<PhysicalItem> {
    const response = await this.api.put<PhysicalItem>(`/physical-items/${id}`, data);
    return response.data;
  }

  async deletePhysicalItem(id: number): Promise<void> {
    await this.api.delete(`/physical-items/${id}`);
  }

  async bulkConfirmCaseTypes(
    items: Array<{
      id: number;
      case_type: import('../lib/casePresets').CaseType;
      has_slipcover: boolean;
      strip_redundant_tags?: boolean;
    }>
  ): Promise<{ updatedCount: number; updatedIds: number[] }> {
    const response = await this.api.post<{ updatedCount: number; updatedIds: number[] }>(
      '/physical-items/bulk-confirm-case-types',
      { items }
    );
    return response.data;
  }

  async addMediaLink(physicalItemId: number, media: any): Promise<PhysicalItem> {
    const response = await this.api.post<PhysicalItem>(`/physical-items/${physicalItemId}/media`, { media });
    return response.data;
  }

  async removeMediaLink(physicalItemId: number, mediaId: number, linkId?: number): Promise<PhysicalItem> {
    const params = linkId ? { linkId } : undefined;
    const response = await this.api.delete<PhysicalItem>(`/physical-items/${physicalItemId}/media/${mediaId}`, { params });
    return response.data;
  }

  async updateMovieFormats(
    physicalItemId: number,
    mediaId: number,
    formats: string[],
    versionNotes?: string | null,
    linkId?: number
  ): Promise<PhysicalItem> {
    const payload: Record<string, any> = { formats };
    if (versionNotes !== undefined) {
      payload.version_notes = versionNotes;
    }
    if (linkId !== undefined) {
      payload.link_id = linkId;
    }
    const response = await this.api.put<PhysicalItem>(`/physical-items/${physicalItemId}/media/${mediaId}/formats`, payload);
    return response.data;
  }

  async bulkCreatePhysicalItems(items: BulkPhysicalItemDto[]): Promise<BulkCreatePhysicalItemsResponse> {
    const response = await this.api.post<BulkCreatePhysicalItemsResponse>('/physical-items/bulk', { items });
    return response.data;
  }

  // Bulk operations
  async bulkSearchMovies(titles: string[]): Promise<BulkSearchResponse> {
    const response = await this.api.post<BulkSearchResponse>('/search/bulk-movies', { titles });
    return response.data;
  }

  // Series methods
  async getSeries(): Promise<Series[]> {
    const response = await this.api.get<Series[]>('/series');
    return response.data;
  }

  async getSeriesById(id: number): Promise<Series> {
    const response = await this.api.get<Series>(`/series/${id}`);
    return response.data;
  }

  async getSeriesMovies(id: number): Promise<Media[]> {
    const response = await this.api.get<Media[]>(`/series/${id}/movies`);
    return response.data;
  }

  async createSeries(data: Omit<Series, 'id' | 'created_at' | 'updated_at'>): Promise<Series> {
    const response = await this.api.post<Series>('/series', data);
    return response.data;
  }

  async updateSeries(id: number, data: Partial<Omit<Series, 'id' | 'created_at' | 'updated_at'>>): Promise<Series> {
    const response = await this.api.put<Series>(`/series/${id}`, data);
    return response.data;
  }

  async deleteSeries(id: number): Promise<void> {
    await this.api.delete(`/series/${id}`);
  }

  async updateSeriesMovieSortOrder(seriesId: number, mediaId: number, sortOrder: number | null): Promise<any> {
    const response = await this.api.post(`/series/${seriesId}/movies/${mediaId}/sort-order`, { sort_order: sortOrder });
    return response.data;
  }

  async bulkUpdateSeriesMovieSortOrders(seriesId: number, sortOrders: Array<{media_id: number; sort_order: number | null}>): Promise<Media[]> {
    const response = await this.api.put<Media[]>(`/series/${seriesId}/movies/sort-orders`, { sort_orders: sortOrders });
    return response.data;
  }

  async populateSeriesFromTMDB(seriesId: number, tmdbCollectionId?: number): Promise<any> {
    const response = await this.api.post(
      `/series/${seriesId}/populate-from-tmdb`,
      tmdbCollectionId !== undefined ? { tmdb_collection_id: tmdbCollectionId } : {}
    );
    return response.data;
  }

  // Settings methods
  async getSettings(): Promise<Settings> {
    const response = await this.api.get<Settings>('/settings');
    return response.data;
  }

  async getSetting(key: string): Promise<{ key: string; value: string }> {
    const response = await this.api.get<{ key: string; value: string }>(`/settings/${key}`);
    return response.data;
  }

  async updateSetting(key: string, value: string): Promise<{ key: string; value: string }> {
    const response = await this.api.put<{ key: string; value: string }>(`/settings/${key}`, {
      value,
    });
    return response.data;
  }

  async updateSettings(settings: Record<string, string>): Promise<Settings> {
    const response = await this.api.post<Settings>('/settings', settings);
    return response.data;
  }

  // Import/Export methods
  async getImportExportSchema(): Promise<any> {
    const response = await this.api.get('/import-export/schema');
    return response.data;
  }

  async exportCollection(): Promise<Blob> {
    const response = await this.api.get('/import-export/export', {
      responseType: 'blob',
    });
    return response.data;
  }

  async validateCSV(csvData: string): Promise<any> {
    const response = await this.api.post('/import-export/validate', { csv_data: csvData });
    return response.data;
  }

  async importCollection(csvData: string, mode: 'add' | 'replace' = 'add'): Promise<any> {
    const response = await this.api.post('/import-export/import', { 
      csv_data: csvData,
      mode,
    });
    return response.data;
  }

  // Statistics methods
  async getStatistics(filters?: {
    format?: string | string[];
    genres?: number[];
    decades?: string[];
    editions?: string[];
    versions?: string[];
    case_types?: string[];
    has_slipcover?: boolean;
    series?: number[];
    director?: string;
    actor?: string;
    ratings?: number[];
    search?: string;
    media_type?: 'all' | 'movie' | 'tv_season';
    archived?: boolean;
  }): Promise<CollectionStatistics> {
    const params: any = {};
    if (filters) {
      if (filters.format) {
        // Handle both single format and array of formats
        if (Array.isArray(filters.format)) {
          params.format = filters.format.join(',');
        } else {
          params.format = filters.format;
        }
      }
      if (filters.genres && filters.genres.length > 0) {
        params.genres = filters.genres.join(',');
      }
      if (filters.decades && filters.decades.length > 0) {
        params.decades = filters.decades.join(',');
      }
      if (filters.editions && filters.editions.length > 0) {
        params.editions = filters.editions.join(',');
      }
      if (filters.versions && filters.versions.length > 0) {
        params.versions = filters.versions.join(',');
      }
      if (filters.case_types && filters.case_types.length > 0) {
        params.case_types = filters.case_types.join(',');
      }
      if (filters.has_slipcover !== undefined) {
        params.has_slipcover = String(filters.has_slipcover);
      }
      if (filters.series && filters.series.length > 0) {
        params.series = filters.series.join(',');
      }
      if (filters.ratings && filters.ratings.length > 0) {
        params.rating = filters.ratings.join(',');
      }
      if (filters.director) {
        params.director = filters.director;
      }
      if (filters.actor) {
        params.actor = filters.actor;
      }
      if (filters.search) {
        params.search = filters.search;
      }
      if (filters.media_type && filters.media_type !== 'all') {
        params.media_type = filters.media_type;
      }
      if (filters.archived) {
        params.archived = 'true';
      }
    }
    const response = await this.api.get<CollectionStatistics>('/statistics', { params });
    return response.data;
  }

  async getDashboardStatistics(): Promise<CollectionDashboardStatistics> {
    const response = await this.api.get<CollectionDashboardStatistics>('/statistics/dashboard');
    return response.data;
  }

  async getPeopleExplorer(): Promise<PeopleExplorerResponse> {
    const response = await this.api.get<PeopleExplorerResponse>('/statistics/people');
    return response.data;
  }

  async resolvePersonProfiles(names: string[]): Promise<Record<string, string | null>> {
    if (names.length === 0) return {};
    const response = await this.api.get<{ profiles: Record<string, string | null> }>(
      '/statistics/people/profiles',
      {
        params: { names: names.join('|') },
      }
    );
    return response.data.profiles || {};
  }

  // Bulk metadata methods
  async startBulkMetadata(): Promise<{ jobId: string | null; total: number; message?: string }> {
    const response = await this.api.post<{ jobId: string | null; total: number; message?: string }>('/media/bulk-metadata');
    return response.data;
  }

  async getBulkMetadataStatus(jobId: string): Promise<any> {
    const response = await this.api.get(`/media/bulk-metadata/${jobId}`);
    return response.data;
  }

  // =============================================
  // Facets
  // =============================================

  async getFacets(): Promise<CollectionFacets> {
    const response = await this.api.get<CollectionFacets>('/statistics/facets');
    return response.data;
  }

  // =============================================
  // Physical Library methods
  // =============================================

  async getLibrary(): Promise<PhysicalLibrary> {
    const response = await this.api.get<PhysicalLibrary>('/library');
    return response.data;
  }

  async getLibrarySummary(): Promise<any> {
    const response = await this.api.get('/library/summary');
    return response.data;
  }

  async getLibraryGroupItems(groupId: number): Promise<{ group_id: number; shelves: Record<number, any[]> }> {
    const response = await this.api.get(`/library/groups/${groupId}`);
    return response.data;
  }

  async updateLibrary(data: { name?: string; display_name?: string }): Promise<PhysicalLibrary> {
    const response = await this.api.put<PhysicalLibrary>('/library', data);
    return response.data;
  }

  // Shelf Groups
  async getShelfGroups(): Promise<ShelfGroup[]> {
    const response = await this.api.get<ShelfGroup[]>('/library/groups');
    return response.data;
  }

  async createShelfGroup(data: CreateShelfGroupDto): Promise<ShelfGroup> {
    const response = await this.api.post<ShelfGroup>('/library/groups', data);
    return response.data;
  }

  async updateShelfGroup(id: number, data: UpdateShelfGroupDto): Promise<ShelfGroup> {
    const response = await this.api.put<ShelfGroup>(`/library/groups/${id}`, data);
    return response.data;
  }

  async deleteShelfGroup(id: number): Promise<void> {
    await this.api.delete(`/library/groups/${id}`);
  }

  async reorderShelfGroups(order: Array<{ id: number; sort_order: number }>): Promise<void> {
    await this.api.put('/library/groups/reorder', { order });
  }

  // Shelves
  async getShelvesInGroup(groupId: number): Promise<Shelf[]> {
    const response = await this.api.get<Shelf[]>(`/library/groups/${groupId}/shelves`);
    return response.data;
  }

  async createShelf(groupId: number, data: CreateShelfDto): Promise<Shelf> {
    const response = await this.api.post<Shelf>(`/library/groups/${groupId}/shelves`, data);
    return response.data;
  }

  async bulkCreateShelves(groupId: number, data: BulkCreateShelvesDto): Promise<Shelf[]> {
    const response = await this.api.post<Shelf[]>(`/library/groups/${groupId}/shelves/bulk`, data);
    return response.data;
  }

  async updateShelf(id: number, data: UpdateShelfDto): Promise<Shelf> {
    const response = await this.api.put<Shelf>(`/library/shelves/${id}`, data);
    return response.data;
  }

  async deleteShelf(id: number): Promise<void> {
    await this.api.delete(`/library/shelves/${id}`);
  }

  async reorderShelves(order: Array<{ id: number; sort_order: number; group_id?: number }>): Promise<void> {
    await this.api.put('/library/shelves/reorder', { order });
  }

  // Shelf Placements
  async getUnassignedItems(search?: string): Promise<PhysicalItem[]> {
    const params: any = {};
    if (search) params.search = search;
    const response = await this.api.get<PhysicalItem[]>('/library/unassigned', { params });
    return response.data;
  }

  async placeItemOnShelf(shelfId: number, physicalItemId: number, position?: number): Promise<ShelfPlacement> {
    const response = await this.api.post<ShelfPlacement>(`/library/shelves/${shelfId}/items`, {
      physical_item_id: physicalItemId,
      position,
    });
    return response.data;
  }

  async reorderShelfItems(shelfId: number, order: Array<{ physical_item_id: number; position: number }>): Promise<void> {
    await this.api.put(`/library/shelves/${shelfId}/items/reorder`, { order });
  }

  async removePlacement(placementId: number): Promise<void> {
    await this.api.delete(`/library/placements/${placementId}`);
  }

  // Apply Sort
  async previewApplySort(sortBy: string, sortOrder: string): Promise<ApplySortPreview> {
    const response = await this.api.post<ApplySortPreview>('/library/apply-sort', {
      sort_by: sortBy,
      sort_order: sortOrder,
    });
    return response.data;
  }

  async confirmApplySort(placements: Array<{ shelf_id: number; items: Array<{ physical_item_id: number; position: number }> }>): Promise<PhysicalLibrary> {
    const response = await this.api.post<PhysicalLibrary>('/library/apply-sort/confirm', { placements });
    return response.data;
  }

  // Shelf Organization (Flow Blocks)
  async getOrganization(): Promise<ShelfOrganization> {
    const response = await this.api.get<ShelfOrganization>('/library/organization');
    return response.data;
  }

  async saveOrganization(blocks: ShelfOrganizationBlock[], headroomUnits?: number): Promise<ShelfOrganization> {
    const response = await this.api.put<ShelfOrganization>('/library/organization', {
      blocks,
      headroom_units: headroomUnits,
    });
    return response.data;
  }

  async previewOrganization(blocks: ShelfOrganizationBlock[], headroomUnits?: number): Promise<OrganizationPreview> {
    const response = await this.api.post<OrganizationPreview>('/library/organization/preview', {
      blocks,
      headroom_units: headroomUnits,
    });
    return response.data;
  }

  async applyOrganization(blocks: ShelfOrganizationBlock[], headroomUnits?: number): Promise<{ library: PhysicalLibrary; preview: OrganizationPreview }> {
    const response = await this.api.post<{ library: PhysicalLibrary; preview: OrganizationPreview }>(
      '/library/organization/apply',
      { blocks, headroom_units: headroomUnits }
    );
    return response.data;
  }

  // Shelving Queue (Minimal-Ripple Assistant)
  async planShelvingQueue(itemIds: number[], boundaryMode?: 'share' | 'shift'): Promise<ShelvingQueuePlan> {
    const response = await this.api.post<ShelvingQueuePlan>('/library/shelving-queue/plan', {
      item_ids: itemIds,
      boundary_mode: boundaryMode,
    });
    return response.data;
  }

  async applyShelvingQueue(itemIds: number[], boundaryMode?: 'share' | 'shift'): Promise<PhysicalLibrary> {
    const response = await this.api.post<PhysicalLibrary>('/library/shelving-queue/apply', {
      item_ids: itemIds,
      boundary_mode: boundaryMode,
    });
    return response.data;
  }

  // Placement pinning
  async setPlacementPinned(placementId: number, isPinned: boolean): Promise<ShelfPlacement> {
    const response = await this.api.put<ShelfPlacement>(`/library/placements/${placementId}/pin`, {
      is_pinned: isPinned,
    });
    return response.data;
  }

  // Shelf Photos (Real-Shelf Gallery)
  async getShelfPhotos(groupId?: number): Promise<ShelfPhoto[]> {
    const params: any = {};
    if (groupId !== undefined) params.group_id = groupId;
    const response = await this.api.get<ShelfPhoto[]>('/library/photos', { params });
    return response.data;
  }

  async uploadShelfPhoto(file: File, data: { group_id?: number | null; caption?: string }): Promise<ShelfPhoto> {
    const formData = new FormData();
    formData.append('image', file);
    if (data.group_id !== undefined && data.group_id !== null) {
      formData.append('group_id', String(data.group_id));
    }
    if (data.caption) {
      formData.append('caption', data.caption);
    }
    const response = await this.api.post<ShelfPhoto>('/library/photos', formData, {
      headers: { 'Content-Type': 'multipart/form-data' },
    });
    return response.data;
  }

  async updateShelfPhoto(id: number, data: { caption?: string | null; group_id?: number | null; shelf_id?: number | null; frame?: any; sort_order?: number }): Promise<ShelfPhoto> {
    const response = await this.api.put<ShelfPhoto>(`/library/photos/${id}`, data);
    return response.data;
  }

  async reorderShelfPhotos(order: Array<{ id: number; sort_order: number }>): Promise<void> {
    await this.api.put('/library/photos/reorder', { order });
  }

  async deleteShelfPhoto(id: number): Promise<void> {
    await this.api.delete(`/library/photos/${id}`);
  }

  // Spine Colors
  async updateSpineColors(physicalItemId: number, data: {
    spine_color?: string | null;
    spine_color_accent?: string | null;
    case_color?: string | null;
    spine_display?: 'color' | 'photo' | null;
    auto_detect?: boolean;
  }): Promise<{ spine_color: string; spine_color_accent: string; case_color: string | null; spine_display: 'color' | 'photo' | null }> {
    const response = await this.api.patch<{ spine_color: string; spine_color_accent: string; case_color: string | null; spine_display: 'color' | 'photo' | null }>(
      `/physical-items/${physicalItemId}/spine-colors`,
      data
    );
    return response.data;
  }

  // =============================================
  // Letterboxd Integration methods
  // =============================================

  async getLetterboxdStatus(): Promise<LetterboxdStatusResponse> {
    const response = await this.api.get<LetterboxdStatusResponse>('/letterboxd/status');
    return response.data;
  }

  async syncLetterboxdRss(username?: string): Promise<{ summary: LetterboxdSyncSummary; status: LetterboxdStatusResponse }> {
    const response = await this.api.post<{ summary: LetterboxdSyncSummary; status: LetterboxdStatusResponse }>(
      '/letterboxd/sync',
      username !== undefined ? { username } : {},
    );
    return response.data;
  }

  async importLetterboxdExport(file: File): Promise<{ summary: LetterboxdSyncSummary; status: LetterboxdStatusResponse }> {
    const formData = new FormData();
    formData.append('file', file);
    const response = await this.api.post<{ summary: LetterboxdSyncSummary; status: LetterboxdStatusResponse }>(
      '/letterboxd/import',
      formData,
      {
        headers: {
          'Content-Type': 'multipart/form-data',
        },
      },
    );
    return response.data;
  }

  async searchLetterboxdCache(query: string, limit = 20): Promise<{ results: LetterboxdCacheItem[] }> {
    const response = await this.api.get<{ results: LetterboxdCacheItem[] }>('/letterboxd/search-cache', {
      params: { q: query, limit },
    });
    return response.data;
  }

  async linkLetterboxdMedia(mediaId: number, cacheId: number): Promise<{ media: Media; status: LetterboxdStatusResponse }> {
    const response = await this.api.post<{ media: Media; status: LetterboxdStatusResponse }>(
      '/letterboxd/link',
      { mediaId, cacheId },
    );
    return response.data;
  }

  async unlinkLetterboxdMedia(mediaId: number): Promise<{ media: Media; status: LetterboxdStatusResponse }> {
    const response = await this.api.post<{ media: Media; status: LetterboxdStatusResponse }>(
      '/letterboxd/unlink',
      { mediaId },
    );
    return response.data;
  }

  async dismissLetterboxdSuggestion(mediaId: number, cacheId: number): Promise<{ status: LetterboxdStatusResponse }> {
    const response = await this.api.post<{ status: LetterboxdStatusResponse }>(
      '/letterboxd/dismiss-suggestion',
      { mediaId, cacheId },
    );
    return response.data;
  }

  async clearLetterboxdData(): Promise<{ status: LetterboxdStatusResponse }> {
    const response = await this.api.delete<{ status: LetterboxdStatusResponse }>('/letterboxd/data');
    return response.data;
  }

  // =============================================
  // Collection History / Timeline methods
  // =============================================

  async getHistory(params?: {
    category?: HistoryCategory;
    date_basis?: 'added' | 'purchased';
    search?: string;
    limit?: number;
    offset?: number;
  }): Promise<HistoryFeedResponse> {
    const queryParams: Record<string, string | number> = {};
    if (params?.category && params.category !== 'all') {
      queryParams.category = params.category;
    }
    if (params?.date_basis) {
      queryParams.date_basis = params.date_basis;
    }
    if (params?.search && params.search.trim()) {
      queryParams.search = params.search.trim();
    }
    if (params?.limit !== undefined) {
      queryParams.limit = params.limit;
    }
    if (params?.offset !== undefined) {
      queryParams.offset = params.offset;
    }
    const response = await this.api.get<HistoryFeedResponse>('/history', {
      params: queryParams,
    });
    return response.data;
  }

  async deleteHistoryEvent(id: number): Promise<{ deletedCount: number; message: string }> {
    const response = await this.api.delete<{ deletedCount: number; message: string }>(
      `/history/${id}`
    );
    return response.data;
  }

  async deleteHistoryEvents(ids: number[]): Promise<{ deletedCount: number; message: string }> {
    const response = await this.api.post<{ deletedCount: number; message: string }>(
      '/history/delete',
      { ids }
    );
    return response.data;
  }

  // =============================================
  // Barcode Scanning & Lookup methods
  // =============================================

  async searchCollections(
    query: string,
    page: number = 1
  ): Promise<{ page: number; results: TMDbCollectionSearchResult[]; total_pages: number; total_results: number }> {
    const response = await this.api.get('/search/collections', {
      params: { q: query, page },
    });
    return response.data;
  }

  async getBarcodeQuota(): Promise<BarcodeQuotaStatus> {
    const response = await this.api.get<BarcodeQuotaStatus>('/barcodes/quota');
    return response.data;
  }

  async checkOwnedBarcodes(barcodes: string[]): Promise<Record<string, BarcodeOwnedMatch[]>> {
    const response = await this.api.post<{ owned: Record<string, BarcodeOwnedMatch[]> }>(
      '/barcodes/check-owned',
      { barcodes }
    );
    return response.data.owned;
  }

  async startBarcodeLookupJob(
    barcodes: string[],
    options?: { forceRefresh?: boolean }
  ): Promise<BarcodeLookupJob> {
    const response = await this.api.post<BarcodeLookupJob>('/barcodes/lookup-jobs', {
      barcodes,
      forceRefresh: options?.forceRefresh ?? false,
    });
    return response.data;
  }

  async getBarcodeLookupJob(jobId: string): Promise<BarcodeLookupJob> {
    const response = await this.api.get<BarcodeLookupJob>(`/barcodes/lookup-jobs/${jobId}`);
    return response.data;
  }

  async cancelBarcodeLookupJob(jobId: string): Promise<{ cancelled: boolean }> {
    const response = await this.api.post<{ cancelled: boolean }>(
      `/barcodes/lookup-jobs/${jobId}/cancel`
    );
    return response.data;
  }
}

export const apiService = new ApiService();

