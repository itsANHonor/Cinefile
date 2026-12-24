import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import PhysicalItemSearchPanel from './PhysicalItemSearchPanel';
import { apiService } from '../services/api.service';

describe('PhysicalItemSearchPanel', () => {
  it('searches Blu-ray.com & Amazon, parses selected release, and completes handoff', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();

    vi.spyOn(apiService, 'searchCovers').mockResolvedValue({
      results: [
        {
          id: 'bluray-123',
          url: 'https://images.static-bluray.com/movies/covers/123_front.jpg',
          thumbnailUrl: 'https://images.static-bluray.com/movies/covers/123_large.jpg',
          title: 'Dune: Part Two 4K Steelbook',
          subtitle: 'Warner Bros · 2024',
          source: 'bluray',
          productUrl: 'https://www.blu-ray.com/movies/Dune-Part-Two-4K-Blu-ray/123/',
        },
      ],
      sourcesStatus: { amazon: 'empty', bluray: 'ok' },
    });

    vi.spyOn(apiService, 'parsePhysicalRelease').mockResolvedValue({
      parsed: {
        cleanedQuery: 'Dune: Part Two',
        suggestedItemName: 'Dune: Part Two 4K Steelbook',
        suggestedFormats: ['4K UHD'],
        suggestedEditionTags: ['Steelbook'],
        mediaTypeHint: 'movie',
        isLikelyBoxSet: false,
        yearHint: 2024,
      },
      tmdbMatches: [
        {
          id: 693134,
          title: 'Dune: Part Two',
          media_type: 'movie',
          release_date: '2024-02-27',
          poster_url: null,
          overview: 'Follow the mythic journey of Paul Atreides.',
          vote_average: 8.2,
        },
      ],
      storeLink: {
        label: 'Blu-ray.com',
        url: 'https://www.blu-ray.com/movies/Dune-Part-Two-4K-Blu-ray/123/',
      },
      asin: null,
    });

    vi.spyOn(apiService, 'extractReleaseBundle').mockResolvedValue({
      source: 'bluray',
      releaseUrl: 'https://www.blu-ray.com/movies/Dune-Part-Two-4K-Blu-ray/123/',
      title: 'Dune Part Two',
      packagingHints: ['SteelBook'],
      images: [
        {
          url: 'https://images.static-bluray.com/movies/covers/123_front.jpg',
          thumbnailUrl: 'https://images.static-bluray.com/movies/covers/123_large.jpg',
          suggestedLabel: 'Front',
          variant: 'front',
        },
      ],
    });

    vi.spyOn(apiService, 'downloadCoverBundle').mockResolvedValue({
      images: [{ url: '/uploads/dune-front.jpg', label: 'Front', filename: 'dune-front.jpg' }],
    });

    render(<PhysicalItemSearchPanel onComplete={onComplete} />);

    const input = screen.getByRole('textbox', { name: 'Search physical items' });
    await user.type(input, 'Dune Part Two 4K');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    const card = await screen.findByText('Dune: Part Two 4K Steelbook');
    await user.click(card);

    expect(await screen.findByText('Step 2 of 2 · Confirm release match')).toBeInTheDocument();
    expect(screen.getByText('Dune: Part Two')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Continue to Item Details' }));

    await waitFor(() => {
      expect(onComplete).toHaveBeenCalledWith(
        expect.objectContaining({
          itemName: 'Dune: Part Two 4K Steelbook',
          formats: ['4K UHD'],
          editionNotes: 'Steelbook',
          images: [{ url: '/uploads/dune-front.jpg', label: 'Front' }],
        })
      );
    });
  });
});
