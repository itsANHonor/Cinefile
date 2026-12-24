import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import CaseTypeReviewModal from './CaseTypeReviewModal';
import { ToastProvider } from '../context/ToastContext';
import { apiService } from '../services/api.service';

vi.mock('../services/api.service', () => ({
  apiService: {
    getPhysicalItems: vi.fn(),
    bulkConfirmCaseTypes: vi.fn(),
  },
}));

describe('CaseTypeReviewModal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    (apiService.getPhysicalItems as any).mockResolvedValue({
      items: [
        {
          id: 101,
          name: 'Dune (4K SteelBook)',
          physical_format: ['4K UHD'],
          edition_notes: 'Steelbook, Best Buy Steelbook',
          thickness_units: 1,
          case_type: null,
          has_slipcover: null,
          media: [],
        },
      ],
      pagination: { total: 1 },
    });
    (apiService.bulkConfirmCaseTypes as any).mockResolvedValue({
      updatedCount: 1,
      updatedIds: [101],
    });
  });

  it('groups unconfirmed items by recommended type and requires explicit opt-in to strip redundant tags', async () => {
    const user = userEvent.setup();
    render(
      <ToastProvider>
        <CaseTypeReviewModal isOpen onClose={vi.fn()} />
      </ToastProvider>
    );

    expect(await screen.findByText('Dune (4K SteelBook)')).toBeInTheDocument();
    expect(screen.getByText(/SteelBook \(Blu-ray \/ 4K G2\)/i)).toBeInTheDocument();

    // Default: opt-in tag cleanup checkbox is unchecked
    const checkbox = screen.getByRole('checkbox', { name: /also remove exact pure-packaging tags/i });
    expect(checkbox).not.toBeChecked();

    await user.click(checkbox);
    await user.click(screen.getByRole('button', { name: /Confirm Group/i }));

    await waitFor(() => {
      expect(apiService.bulkConfirmCaseTypes).toHaveBeenCalledWith([
        {
          id: 101,
          case_type: 'steelbook_g2',
          has_slipcover: false,
          strip_redundant_tags: true,
        },
      ]);
    });
  });
});
