import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '../test/utils';
import FormatSelector from './FormatSelector';

describe('FormatSelector', () => {
  it('separates cut presets from presentation presets and excludes release labels', () => {
    renderWithProviders(
      <FormatSelector
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        movieTitle="Blade Runner"
        availableVersionTags={[]}
      />
    );

    expect(screen.getByRole('heading', { name: 'Formats & Cut' })).toBeInTheDocument();
    expect(screen.getByText(/Configure this entry for/i)).toHaveTextContent(
      'Configure this entry for Blade Runner in this release'
    );
    expect(screen.getByText('Release / Edition')).toBeInTheDocument();

    expect(screen.getByText('Cuts:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Theatrical' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: "+ Director's Cut" })).toBeInTheDocument();

    expect(screen.getByText('Presentation:')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ IMAX' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Remastered' })).toBeInTheDocument();

    expect(screen.queryByRole('button', { name: '+ Special Edition' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ Ultimate Edition' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: '+ 3D' })).not.toBeInTheDocument();
  });

  it('shows a multi-tag nudge only when two or more cut/version tags are selected', async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <FormatSelector
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        movieTitle="Blade Runner"
        availableVersionTags={[]}
      />
    );

    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Theatrical' }));
    expect(screen.queryByRole('note')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: '+ Final Cut' }));
    expect(screen.getByRole('note')).toHaveTextContent(
      'Multiple tags mean this single entry includes all of them'
    );
  });
});
