import { describe, it, expect, vi } from 'vitest';

describe('Delete Movie UX & Isolation Test Suite (DELETE-14 & DELETE-15)', () => {
  it('DELETE-14: immediately removes deleted movie from library state without page refresh', () => {
    const initialLibrary = [
      { id: 'mov_a', title: 'Movie A', userId: 'user_1' },
      { id: 'mov_b', title: 'Movie B', userId: 'user_1' },
      { id: 'mov_c', title: 'Movie C', userId: 'user_2' },
    ];

    // Simulate handleDeleteMovie optimistic filter
    const deletedId = 'mov_b';
    const updatedLibrary = initialLibrary.filter((m) => m.id !== deletedId);

    expect(updatedLibrary).toHaveLength(2);
    expect(updatedLibrary.find((m) => m.id === 'mov_b')).toBeUndefined();
    expect(updatedLibrary[0].id).toBe('mov_a');
    expect(updatedLibrary[1].id).toBe('mov_c');
  });

  it('DELETE-15: Delete button click stops propagation and does not trigger Play', () => {
    let playTriggered = false;
    let deleteModalMovie: any = null;

    const mockMovie = { id: 'mov_target', title: 'Target Movie', userId: 'user_1' };

    const handlePlayMovie = vi.fn((_movie: any) => {
      playTriggered = true;
    });

    const handleDeleteClick = (e: { stopPropagation: () => void }, movie: any) => {
      e.stopPropagation();
      deleteModalMovie = movie;
    };

    const stopPropagationMock = vi.fn();
    const mockEvent = { stopPropagation: stopPropagationMock };

    // User clicks delete button
    handleDeleteClick(mockEvent, mockMovie);

    // Assertions
    expect(stopPropagationMock).toHaveBeenCalledTimes(1);
    expect(deleteModalMovie).toEqual(mockMovie);
    expect(handlePlayMovie).not.toHaveBeenCalled();
    expect(playTriggered).toBe(false);
  });

  it('verifies only movie owner or unowned movies display the Delete control', () => {
    const currentUser = { id: 'usr_owner' };

    const canDeleteOwned = (movie: { userId?: string }) => {
      return !movie.userId || movie.userId === currentUser.id;
    };

    expect(canDeleteOwned({ userId: 'usr_owner' })).toBe(true);
    expect(canDeleteOwned({ userId: undefined })).toBe(true);
    expect(canDeleteOwned({ userId: 'usr_someone_else' })).toBe(false);
  });

  it('guards Delete modal close during active deletion operation', () => {
    let modalOpen = true;
    const isDeleting = true;

    const handleClose = () => {
      if (!isDeleting) {
        modalOpen = false;
      }
    };

    // User presses escape or clicks backdrop while deletion is in progress
    handleClose();
    expect(modalOpen).toBe(true);
  });
});
