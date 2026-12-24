/* ============================================================================
   mobileKbToggle.ts — Mobile-Only Floating ABC/123 Virtual Keyboard IME Switcher
   ----------------------------------------------------------------------------
   Extracted from app.ts (SMP-026) for single-responsibility modularity.
   Provides zero-lag synchronous blur()->focus() IME layout switching inside
   user touch gestures while preserving caret selection and input focus.
   ============================================================================ */

let switchingKbMode = false;

export function isSwitchingKeyboardMode(): boolean {
  return switchingKbMode;
}

export function initMobileKeyboardToggle(defaultInputEl: HTMLInputElement | null): HTMLElement | null {
  const abcBtn = document.getElementById('abcToggleBtn') as HTMLButtonElement | null;
  if (!abcBtn) return null;

  abcBtn.hidden = true;
  abcBtn.classList.add('abc-keyboard-float');
  if (abcBtn.parentElement !== document.body) {
    document.body.appendChild(abcBtn);
  }

  let activeKbInput: HTMLInputElement | null = null;
  let blurHideTimer: ReturnType<typeof setTimeout> | null = null;
  let isInteractingWithAbc = false;
  let lastToggleAt = 0;
  let rafPosId = 0;
  let lastBottomPx = -1;
  let lastVisible = false;
  let lastIsNumeric: boolean | null = null;

  const mqMobileWidth = window.matchMedia ? window.matchMedia('(max-width: 720px)') : null;
  const mqCoarsePointer = window.matchMedia
    ? window.matchMedia('(hover: none) and (pointer: coarse)')
    : null;

  const isMobileOrTouchLayout = () =>
    Boolean(
      (mqMobileWidth && mqMobileWidth.matches) || (mqCoarsePointer && mqCoarsePointer.matches)
    );

  const isEligibleKbInput = (el: unknown): el is HTMLInputElement => {
    if (!el || el.tagName !== 'INPUT' || el.disabled || el.readOnly) return false;
    if (
      el.id === 'dmartAdjQtyInput' ||
      el.classList.contains('dmart-adjust-qty') ||
      el.classList.contains('cyc-floor-input')
    ) {
      return false;
    }
    const type = String(el.type || 'text').toLowerCase();
    return type === 'text' || type === 'search' || type === 'tel';
  };

  const syncAbcButtonLabel = (inp: HTMLInputElement, force: boolean = false) => {
    const mode = String(inp.getAttribute('inputmode') || inp.inputMode || 'text').toLowerCase();
    const isNumeric = mode === 'numeric' || mode === 'decimal';
    if (!force && lastIsNumeric === isNumeric) return;
    lastIsNumeric = isNumeric;
    abcBtn.classList.toggle('is-letters', !isNumeric);
    abcBtn.textContent = isNumeric ? 'ABC' : '123';
    abcBtn.setAttribute('aria-pressed', String(!isNumeric));
    abcBtn.setAttribute(
      'aria-label',
      isNumeric ? 'Switch keyboard to letters (ABC)' : 'Switch keyboard to numbers (123)'
    );
  };

  const hideAbcFloat = () => {
    if (!lastVisible && abcBtn.hidden) return;
    lastVisible = false;
    lastBottomPx = -1;
    abcBtn.classList.remove('abc-float-visible');
    abcBtn.hidden = true;
  };

  const positionAbcFloat = () => {
    rafPosId = 0;
    if (!abcBtn) return;
    if (!isMobileOrTouchLayout()) {
      hideAbcFloat();
      abcBtn.style.bottom = '';
      abcBtn.style.right = '';
      return;
    }
    const focused = isEligibleKbInput(document.activeElement)
      ? (document.activeElement as HTMLInputElement)
      : null;
    if (focused) {
      activeKbInput = focused;
    }
    const target =
      focused || (isInteractingWithAbc || switchingKbMode ? activeKbInput : null);
    const isFineDesktop =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(min-width: 721px) and (hover: hover) and (pointer: fine)').matches;
    if (!target || isFineDesktop) {
      hideAbcFloat();
      return;
    }
    syncAbcButtonLabel(target);
    const vv = window.visualViewport;
    const gap = 12;
    let bottom = gap;
    if (vv) {
      const offsetFromLayoutBottom = Math.max(
        0,
        window.innerHeight - (vv.offsetTop + vv.height)
      );
      bottom = Math.max(gap, Math.round(offsetFromLayoutBottom + gap));
    }
    if (bottom !== lastBottomPx) {
      lastBottomPx = bottom;
      abcBtn.style.bottom = bottom + 'px';
      abcBtn.style.right = '14px';
    }
    if (!lastVisible || abcBtn.hidden) {
      lastVisible = true;
      abcBtn.hidden = false;
      abcBtn.classList.add('abc-float-visible');
    }
  };

  const schedulePositionAbcFloat = () => {
    if (rafPosId) return;
    rafPosId = requestAnimationFrame(positionAbcFloat);
  };

  abcBtn.addEventListener(
    'touchstart',
    () => {
      isInteractingWithAbc = true;
      if (blurHideTimer) {
        clearTimeout(blurHideTimer);
        blurHideTimer = null;
      }
    },
    { passive: true }
  );

  abcBtn.addEventListener('pointerdown', (e: PointerEvent) => {
    isInteractingWithAbc = true;
    if (blurHideTimer) {
      clearTimeout(blurHideTimer);
      blurHideTimer = null;
    }
    if (e.pointerType === 'mouse') {
      e.preventDefault();
    }
    e.stopPropagation();
  });

  abcBtn.addEventListener('mousedown', (e: Event) => {
    isInteractingWithAbc = true;
    e.preventDefault();
    e.stopPropagation();
  });

  const toggleKbInputMode = (e: Event) => {
    const now = Date.now();
    if (now - lastToggleAt < 300) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    lastToggleAt = now;
    e.preventDefault();
    e.stopPropagation();

    const target =
      (isEligibleKbInput(document.activeElement)
        ? (document.activeElement as HTMLInputElement)
        : activeKbInput) || defaultInputEl;
    if (!target) {
      isInteractingWithAbc = false;
      return;
    }
    if (blurHideTimer) {
      clearTimeout(blurHideTimer);
      blurHideTimer = null;
    }

    const curMode = String(
      target.getAttribute('inputmode') || target.inputMode || 'text'
    ).toLowerCase();
    const nextMode = curMode === 'numeric' || curMode === 'decimal' ? 'text' : 'numeric';
    const selStart = target.selectionStart;
    const selEnd = target.selectionEnd;

    switchingKbMode = true;
    activeKbInput = target;
    try {
      target.inputMode = nextMode;
      target.setAttribute('inputmode', nextMode);
      syncAbcButtonLabel(target, true);

      if (document.activeElement === target) {
        target.blur();
      }
      target.focus({ preventScroll: true });
      if (typeof selStart === 'number' && typeof selEnd === 'number') {
        try { target.setSelectionRange(selStart, selEnd); } catch (_err) { /* ignore */ }
      }
    } catch (_err) { /* ignore */ } finally {
      queueMicrotask(() => {
        switchingKbMode = false;
        isInteractingWithAbc = false;
        schedulePositionAbcFloat();
      });
    }
  };

  abcBtn.addEventListener('touchend', toggleKbInputMode, { passive: false });
  abcBtn.addEventListener('click', toggleKbInputMode);
  abcBtn.addEventListener(
    'touchcancel',
    () => {
      isInteractingWithAbc = false;
    },
    { passive: true }
  );

  document.addEventListener('focusin', (e: Event) => {
    if (!isEligibleKbInput(e.target)) return;
    if (blurHideTimer) {
      clearTimeout(blurHideTimer);
      blurHideTimer = null;
    }
    activeKbInput = e.target as HTMLInputElement;
    if (!switchingKbMode) {
      positionAbcFloat();
    }
  });

  document.addEventListener('focusout', (e: FocusEvent) => {
    if (switchingKbMode || isInteractingWithAbc || e.relatedTarget === abcBtn) return;
    if (blurHideTimer) clearTimeout(blurHideTimer);
    blurHideTimer = setTimeout(() => {
      if (switchingKbMode || isInteractingWithAbc) return;
      if (!isEligibleKbInput(document.activeElement)) {
        activeKbInput = null;
        hideAbcFloat();
      }
    }, 110);
  });

  if (window.visualViewport) {
    window.visualViewport.addEventListener('resize', schedulePositionAbcFloat, {
      passive: true,
    });
    window.visualViewport.addEventListener('scroll', schedulePositionAbcFloat, {
      passive: true,
    });
  }
  window.addEventListener('resize', schedulePositionAbcFloat, { passive: true });
  positionAbcFloat();
  return abcBtn;
}
