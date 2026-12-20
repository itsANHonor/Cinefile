import { useCallback, useEffect, useRef, useState } from 'react';

export function useCardImage(imageUrl: string | undefined) {
  const [imageFailed, setImageFailed] = useState(false);
  const [imageLoaded, setImageLoaded] = useState(false);
  const [imageRetryCount, setImageRetryCount] = useState(0);
  const [isCardVisible, setIsCardVisible] = useState(
    () => typeof IntersectionObserver === 'undefined'
  );

  const cardRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []);

  const setImgRef = useCallback((node: HTMLImageElement | null) => {
    imgRef.current = node;
    if (node && node.complete && node.naturalWidth > 0) {
      setImageLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (retryTimerRef.current) {
      clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    setImageFailed(false);
    setImageRetryCount(0);
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setImageLoaded(true);
    } else {
      setImageLoaded(false);
    }
  }, [imageUrl]);

  useEffect(() => {
    if (isCardVisible || typeof IntersectionObserver === 'undefined') return;
    const el = cardRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setIsCardVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [isCardVisible]);

  // Safety check: once the card is visible, verify whether the image finished loading in cache
  useEffect(() => {
    if (!isCardVisible || imageLoaded || imageFailed || !imageUrl) return;
    const img = imgRef.current;
    if (img && img.complete && img.naturalWidth > 0) {
      setImageLoaded(true);
    }
  }, [isCardVisible, imageLoaded, imageFailed, imageUrl, imageRetryCount]);

  const handleImageError = useCallback(() => {
    if (imageRetryCount < 1) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => {
        setImageRetryCount((prev) => prev + 1);
      }, 600);
      return;
    }
    setImageFailed(true);
  }, [imageRetryCount]);

  return {
    cardRef,
    setImgRef,
    imageFailed,
    imageLoaded,
    setImageLoaded,
    imageRetryCount,
    isCardVisible,
    handleImageError,
  };
}
