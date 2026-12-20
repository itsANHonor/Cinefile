import { describe, expect, it } from 'vitest';
import { getTvShowDisplayTitle, getTvShowGroupKey } from '../src/services/media-collection.service';

describe('media-collection TV show grouping helpers', () => {
  it('prefers tv_show_name and strips trailing season suffixes from titles', () => {
    expect(
      getTvShowDisplayTitle({ tv_show_name: 'Breaking Bad', title: 'Breaking Bad - Season 3' })
    ).toBe('Breaking Bad');
    expect(getTvShowDisplayTitle({ title: 'Twin Peaks: Season 1' })).toBe('Twin Peaks');
    expect(getTvShowDisplayTitle({ title: 'Doctor Who - Specials' })).toBe('Doctor Who');
  });

  it('keys by tv_show_tmdb_id when present, otherwise normalized show title', () => {
    expect(
      getTvShowGroupKey({ tv_show_tmdb_id: 1396, tv_show_name: 'Breaking Bad', title: 'BB S1' })
    ).toBe('tv:tmdb:1396');
    expect(getTvShowGroupKey({ title: 'Twin Peaks - Season 1' })).toBe(
      getTvShowGroupKey({ title: 'Twin Peaks: Season 2' })
    );
  });
});
