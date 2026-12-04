'use strict';

for (const section of document.querySelectorAll('.hood-comparison')) {
  const slider = section.querySelector('.hood-compare-input');
  if (!slider) continue;

  const update = () => {
    const before = Math.max(0, Math.min(100, Number(slider.value)));
    section.style.setProperty('--hood-split', `${before}%`);
    slider.setAttribute('aria-valuetext', `${before}% before, ${100 - before}% after`);
  };

  slider.addEventListener('input', update);
  update();
  section.setAttribute('data-slider-ready', '');
}
