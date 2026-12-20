import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export function useExpandingCardInfo(seriesText: string) {
  const [isExpanded, setIsExpanded] = useState(false);
  const [isUnclamped, setIsUnclamped] = useState(false);

  const slotRef = useRef<HTMLDivElement>(null);
  const drawerRef = useRef<HTMLDivElement>(null);
  const seriesRowRef = useRef<HTMLParagraphElement>(null);
  const seriesSpanRef = useRef<HTMLSpanElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const metaRef = useRef<HTMLParagraphElement>(null);
  const lastMeasuredHeightsRef = useRef<{
    drawer: number;
    series: number;
    title: number;
    meta: number;
  } | null>(null);
  const hoverTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    };
  }, []);

  const hasTextOverflow = useCallback(() => {
    const checkEl = (el: HTMLElement | null) =>
      Boolean(el && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1));

    return checkEl(seriesSpanRef.current) || checkEl(titleRef.current) || checkEl(metaRef.current);
  }, []);

  const clearInlineHeights = useCallback(() => {
    if (drawerRef.current) drawerRef.current.style.height = '';
    if (seriesRowRef.current) seriesRowRef.current.style.height = '';
    if (titleRef.current) titleRef.current.style.height = '';
    if (metaRef.current) metaRef.current.style.height = '';
    lastMeasuredHeightsRef.current = null;
  }, []);

  const expandCardInfo = useCallback(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!isUnclamped && !hasTextOverflow()) {
      return;
    }
    const drawer = drawerRef.current;
    const slot = slotRef.current;
    if (drawer && slot) {
      lastMeasuredHeightsRef.current = {
        drawer: drawer.offsetHeight || slot.clientHeight,
        series: seriesRowRef.current?.offsetHeight || 16,
        title: titleRef.current?.offsetHeight || (seriesText ? 20 : 40),
        meta: metaRef.current?.offsetHeight || 16,
      };
    }
    setIsUnclamped(true);
    setIsExpanded(true);
  }, [hasTextOverflow, isUnclamped, seriesText]);

  const collapseCardInfo = useCallback(() => {
    if (hoverTimerRef.current) {
      clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = null;
    }
    if (!isExpanded && !isUnclamped) return;
    setIsExpanded(false);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      clearInlineHeights();
      setIsUnclamped(false);
    }, 240);
  }, [clearInlineHeights, isExpanded, isUnclamped]);

  const handleMouseEnter = useCallback(() => {
    if (hoverTimerRef.current) clearTimeout(hoverTimerRef.current);
    hoverTimerRef.current = setTimeout(() => {
      expandCardInfo();
    }, 70);
  }, [expandCardInfo]);

  const handleMouseLeave = useCallback(() => {
    collapseCardInfo();
  }, [collapseCardInfo]);

  const handleFocus = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      expandCardInfo();
    },
    [expandCardInfo]
  );

  const handleBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
      collapseCardInfo();
    },
    [collapseCardInfo]
  );

  useLayoutEffect(() => {
    const drawer = drawerRef.current;
    const slot = slotRef.current;
    if (!drawer || !slot) return;

    const baseHeight = slot.clientHeight;
    if (baseHeight === 0) return;

    const seriesEl = seriesRowRef.current;
    const titleEl = titleRef.current;
    const metaEl = metaRef.current;
    const restSeriesH = 16;
    const restTitleH = seriesText ? 20 : 40;
    const restMetaH = 16;

    if (isExpanded && isUnclamped) {
      const starts = lastMeasuredHeightsRef.current ?? {
        drawer: baseHeight,
        series: restSeriesH,
        title: restTitleH,
        meta: restMetaH,
      };

      if (seriesEl) seriesEl.style.height = 'auto';
      if (titleEl) titleEl.style.height = 'auto';
      if (metaEl) metaEl.style.height = 'auto';
      drawer.style.height = 'auto';

      const targetSeriesH = seriesEl ? Math.max(restSeriesH, seriesEl.scrollHeight) : restSeriesH;
      const targetTitleH = titleEl ? Math.max(restTitleH, titleEl.scrollHeight) : restTitleH;
      const targetMetaH = metaEl ? Math.max(restMetaH, metaEl.scrollHeight) : restMetaH;
      const targetDrawerH = Math.max(
        baseHeight,
        drawer.scrollHeight,
        baseHeight + (targetSeriesH - restSeriesH) + (targetTitleH - restTitleH) + (targetMetaH - restMetaH)
      );

      if (targetDrawerH <= baseHeight + 1) {
        clearInlineHeights();
        setIsExpanded(false);
        setIsUnclamped(false);
        return;
      }

      if (seriesEl) seriesEl.style.height = `${starts.series}px`;
      if (titleEl) titleEl.style.height = `${starts.title}px`;
      if (metaEl) metaEl.style.height = `${starts.meta}px`;
      drawer.style.height = `${starts.drawer}px`;

      void drawer.offsetHeight;

      if (seriesEl) seriesEl.style.height = `${targetSeriesH}px`;
      if (titleEl) titleEl.style.height = `${targetTitleH}px`;
      if (metaEl) metaEl.style.height = `${targetMetaH}px`;
      drawer.style.height = `${targetDrawerH}px`;
    } else if (!isExpanded && isUnclamped) {
      const curDrawerH = drawer.offsetHeight || baseHeight;
      const curSeriesH = seriesEl ? seriesEl.offsetHeight || restSeriesH : restSeriesH;
      const curTitleH = titleEl ? titleEl.offsetHeight || restTitleH : restTitleH;
      const curMetaH = metaEl ? metaEl.offsetHeight || restMetaH : restMetaH;

      if (seriesEl) seriesEl.style.height = `${curSeriesH}px`;
      if (titleEl) titleEl.style.height = `${curTitleH}px`;
      if (metaEl) metaEl.style.height = `${curMetaH}px`;
      drawer.style.height = `${curDrawerH}px`;

      void drawer.offsetHeight;

      if (seriesEl) seriesEl.style.height = `${restSeriesH}px`;
      if (titleEl) titleEl.style.height = `${restTitleH}px`;
      if (metaEl) metaEl.style.height = `${restMetaH}px`;
      drawer.style.height = `${baseHeight}px`;
    }
  }, [clearInlineHeights, isExpanded, isUnclamped, seriesText]);

  const handleDrawerTransitionEnd = (e: React.TransitionEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget || e.propertyName !== 'height') return;
    if (!isExpanded) {
      if (closeTimerRef.current) {
        clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      clearInlineHeights();
      setIsUnclamped(false);
    }
  };

  return {
    isExpanded,
    isUnclamped,
    slotRef,
    drawerRef,
    seriesRowRef,
    seriesSpanRef,
    titleRef,
    metaRef,
    handleMouseEnter,
    handleMouseLeave,
    handleFocus,
    handleBlur,
    handleDrawerTransitionEnd,
  };
}
