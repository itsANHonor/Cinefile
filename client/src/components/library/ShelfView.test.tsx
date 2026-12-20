import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { DndContext } from '@dnd-kit/core';
import { renderWithProviders } from '../../test/utils';
import ShelfView from './ShelfView';
import type { Shelf } from '../../types';

const shelf: Shelf = {
  id: 1,
  group_id: 1,
  name: 'shelf-a',
  display_name: 'Shelf A',
  capacity_units: 20,
  sort_order: 0,
  used_units: 1,
  placements: [
    {
      id: 10,
      shelf_id: 1,
      physical_item_id: 42,
      position: 0,
      physical_item: {
        id: 42,
        name: 'Blade Runner',
        thickness_units: 1,
        media: [],
      } as any,
    },
  ],
};

function renderShelf(onItemClick: (id: number) => void, isEditMode = false) {
  return renderWithProviders(
    <DndContext>
      <ShelfView shelf={shelf} isEditMode={isEditMode} onItemClick={onItemClick} />
    </DndContext>
  );
}

function mockBoundingRect(element: Element, rect: Partial<DOMRect>) {
  vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    width: 0,
    height: 0,
    ...rect,
    toJSON: () => ({}),
  } as DOMRect);
}

/**
 * Regression coverage for ITS-28 (bug B4).
 *
 * Shelf spines must be reachable by pointer *and* keyboard. The spine was
 * previously a bare <div onClick>, so it was unreachable via Tab/Enter.
 */
describe('ShelfView spine interaction', () => {
  it('exposes each spine as a labelled, focusable button', () => {
    renderShelf(vi.fn());

    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(spine).toBeInTheDocument();
    expect(spine).toHaveAttribute('tabIndex', '0');
  });

  it('fires onItemClick when the spine is clicked', async () => {
    const onItemClick = vi.fn();
    const user = userEvent.setup();
    renderShelf(onItemClick);

    await user.click(screen.getByRole('button', { name: /open details for blade runner/i }));

    expect(onItemClick).toHaveBeenCalledWith(42);
  });

  it('fires onItemClick on Enter and Space', async () => {
    const onItemClick = vi.fn();
    const user = userEvent.setup();
    renderShelf(onItemClick);

    screen.getByRole('button', { name: /open details for blade runner/i }).focus();

    await user.keyboard('{Enter}');
    expect(onItemClick).toHaveBeenCalledTimes(1);

    await user.keyboard(' ');
    expect(onItemClick).toHaveBeenCalledTimes(2);
    expect(onItemClick).toHaveBeenLastCalledWith(42);
  });

  it('applies touch-action none to the draggable wrapper in edit mode', () => {
    const { container } = renderShelf(vi.fn(), true);

    // Guards ITS-29: without touch-none a touch-drag scrolls the page instead.
    expect(container.querySelector('.touch-none')).not.toBeNull();
  });

  it('dims non-matching spines in-place and shows match count when matchingItemIds is provided', () => {
    const { container, rerender } = renderWithProviders(
      <DndContext>
        <ShelfView
          shelf={shelf}
          isEditMode={false}
          matchingItemIds={new Set([999])}
          onItemClick={vi.fn()}
        />
      </DndContext>
    );

    expect(screen.getByText('0 matches')).toBeInTheDocument();
    expect(container.querySelector('[data-filter-state="dimmed"]')).not.toBeNull();

    rerender(
      <DndContext>
        <ShelfView
          shelf={shelf}
          isEditMode={false}
          matchingItemIds={new Set([42])}
          onItemClick={vi.fn()}
        />
      </DndContext>
    );

    expect(screen.getByText('1 match')).toBeInTheDocument();
    expect(container.querySelector('[data-filter-state="matched"]')).not.toBeNull();
  });

  it('shifts the hover overlay inward at the left edge of the scrollable shelf area', async () => {
    const user = userEvent.setup();
    const { container } = renderShelf(vi.fn());
    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    const itemElement = spine.parentElement as HTMLElement;
    const scrollContainer = container.querySelector('[data-shelf-scroll-container]') as HTMLElement;

    expect(scrollContainer).not.toBeNull();
    mockBoundingRect(itemElement, { left: 0, width: 40 });
    mockBoundingRect(scrollContainer, { left: 0, right: 800, width: 800 });

    await user.hover(spine);

    const overlay = itemElement.querySelector('.pointer-events-none') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.style.left).toBe('calc(50% + 74px)');
  });

  it('shifts the hover overlay inward at the right edge of the scrollable shelf area', async () => {
    const user = userEvent.setup();
    const { container } = renderShelf(vi.fn());
    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    const itemElement = spine.parentElement as HTMLElement;
    const scrollContainer = container.querySelector('[data-shelf-scroll-container]') as HTMLElement;

    expect(scrollContainer).not.toBeNull();
    mockBoundingRect(itemElement, { left: 760, width: 40 });
    mockBoundingRect(scrollContainer, { left: 0, right: 800, width: 800 });

    await user.hover(spine);

    const overlay = itemElement.querySelector('.pointer-events-none') as HTMLElement;
    expect(overlay).not.toBeNull();
    expect(overlay.style.left).toBe('calc(50% - 74px)');
  });
});

describe('ShelfView spine representation', () => {
  function shelfWithItem(itemOverrides: Record<string, unknown>): Shelf {
    return {
      ...shelf,
      placements: [
        {
          id: 10,
          shelf_id: 1,
          physical_item_id: 42,
          position: 0,
          physical_item: {
            id: 42,
            name: 'Blade Runner',
            thickness_units: 1,
            media: [],
            ...itemOverrides,
          } as any,
        },
      ],
    };
  }

  function renderItemShelf(itemOverrides: Record<string, unknown>) {
    return renderWithProviders(
      <DndContext>
        <ShelfView shelf={shelfWithItem(itemOverrides)} isEditMode={false} onItemClick={vi.fn()} />
      </DndContext>
    );
  }

  it('layers cover art under a translucent sleeve-color tint without any blur', () => {
    renderItemShelf({
      spine_color: '#aa5500',
      spine_color_accent: '#f0f0f0',
      cover_art_url: 'https://example.com/poster.jpg',
      physical_format: ['Blu-ray'],
    });

    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(spine.style.backgroundColor).toBe('rgb(170, 85, 0)');
    // Cover art is present, tinted by the sampled sleeve color
    const coverImg = spine.querySelector('img') as HTMLImageElement;
    expect(coverImg).not.toBeNull();
    expect(coverImg.src).toBe('https://example.com/poster.jpg');
    const tint = spine.querySelector('[data-testid="spine-tint"]') as HTMLElement;
    expect(tint).not.toBeNull();
    expect(tint.style.background).toContain('rgba(170, 85, 0, 0.55)');
    // The frosted blur that made everything look washed stays gone
    expect(spine.innerHTML).not.toContain('backdrop-filter');
    // Vertical title still rendered
    expect(screen.getByText('Blade Runner')).toBeInTheDocument();
  });

  it('renders flat color without a tint layer when the item has no cover', () => {
    renderItemShelf({
      spine_color: '#aa5500',
      physical_format: ['Blu-ray'],
    });

    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(spine.querySelector('img')).toBeNull();
    expect(spine.querySelector('[data-testid="spine-tint"]')).toBeNull();
    expect(spine.querySelector('[data-case-edge="top"]')).not.toBeNull();
  });

  it('uses blue case edges for Blu-ray-only items and black for 4K or DVD', () => {
    const { unmount } = renderItemShelf({ physical_format: ['Blu-ray'] });
    let spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(
      (spine.querySelector('[data-case-edge="top"]') as HTMLElement).style.backgroundColor
    ).toBe('rgb(15, 76, 155)'); // CASE_COLOR_BLURAY_BLUE
    unmount();

    renderItemShelf({ physical_format: ['4K UHD', 'Blu-ray'] });
    spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(
      (spine.querySelector('[data-case-edge="top"]') as HTMLElement).style.backgroundColor
    ).toBe('rgb(23, 23, 26)'); // CASE_COLOR_BLACK
    expect(
      (spine.querySelector('[data-case-edge="bottom"]') as HTMLElement).style.backgroundColor
    ).toBe('rgb(23, 23, 26)');
  });

  it('prefers the user-overridden case color over the format default', () => {
    renderItemShelf({ physical_format: ['Blu-ray'], case_color: '#ff0000' });
    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(
      (spine.querySelector('[data-case-edge="top"]') as HTMLElement).style.backgroundColor
    ).toBe('rgb(255, 0, 0)');
  });

  it('renders the spine photo full-bleed when one is labeled Spine', () => {
    renderItemShelf({
      physical_format: ['Blu-ray'],
      custom_images: [
        { url: '/uploads/front.jpg', label: 'Front' },
        { url: '/uploads/spine.jpg', label: 'Spine' },
      ],
    });

    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    const img = spine.querySelector('img') as HTMLImageElement;
    expect(img).not.toBeNull();
    expect(img.src).toContain('/uploads/spine.jpg');
    // Photo replaces the color representation entirely
    expect(spine.querySelector('[data-case-edge]')).toBeNull();
  });

  it('forces the color representation when spine_display is color even with a spine photo', () => {
    renderItemShelf({
      spine_display: 'color',
      custom_images: [{ url: '/uploads/spine.jpg', label: 'Spine' }],
    });

    const spine = screen.getByRole('button', { name: /open details for blade runner/i });
    expect(spine.querySelector('img')).toBeNull();
    expect(spine.querySelector('[data-case-edge="top"]')).not.toBeNull();
  });
});
