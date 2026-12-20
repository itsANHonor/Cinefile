export function lockBodyScroll(lock: boolean) {
  const previousOverflow = document.body.style.overflow;
  const previousPaddingRight = document.body.style.paddingRight;
  if (lock) {
    const beforeWidth = document.documentElement.clientWidth;
    document.body.style.overflow = 'hidden';
    const afterWidth = document.documentElement.clientWidth;
    const scrollbarDelta = afterWidth - beforeWidth;
    if (scrollbarDelta > 0) {
      const computedPaddingRight =
        parseFloat(window.getComputedStyle(document.body).paddingRight) || 0;
      document.body.style.paddingRight = `${computedPaddingRight + scrollbarDelta}px`;
    }
  } else {
    document.body.style.overflow = previousOverflow || '';
    document.body.style.paddingRight = previousPaddingRight || '';
  }
  return () => {
    document.body.style.overflow = previousOverflow;
    document.body.style.paddingRight = previousPaddingRight;
  };
}
