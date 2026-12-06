import { bookingDuration } from './booking-ui.js';

export function durationOptions(max = 480) {
  return Array.from({ length: Math.max(0, Math.floor(Number(max) / 5)) }, (_, i) => (i + 1) * 5);
}

// Число остаётся в исходном input/FormData, человек работает с кнопкой и DOM-модалкой.
export function enhanceDurationInputs(root = document) {
  root.querySelectorAll('[data-duration-picker]').forEach(input => {
    let trigger = input.nextElementSibling;
    if (!trigger?.classList.contains('duration-trigger')) {
      trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'duration-trigger';
      trigger.setAttribute('aria-haspopup', 'dialog');
      if (input.id) {
        trigger.id = `${input.id}Trigger`;
        document.querySelectorAll(`label[for="${input.id}"]`).forEach(label => label.htmlFor = trigger.id);
      }
      input.hidden = true;
      // Скрытое required-поле браузер не может сфокусировать; пустое значение проверяет форма.
      input.required = false;
      // Старые значения (например, 83) сохраняются без округления до явного выбора.
      input.step = 'any';
      input.after(trigger);
      trigger.addEventListener('click', () => {
        if (!input.disabled) openDurationPicker(input, trigger);
      });
    }
    trigger.disabled = input.disabled;
    trigger.textContent = Number(input.value) > 0 ? bookingDuration(Number(input.value)) : 'Выбрать время';
    trigger.setAttribute('aria-label', `Длительность: ${trigger.textContent}`);
  });
}

function openDurationPicker(input, trigger) {
  if (document.querySelector('.duration-picker')) return;
  const values = durationOptions(input.getAttribute('max') || 480);
  let selected = Number(input.value);
  const overlay = document.createElement('div');
  overlay.className = 'duration-picker';
  overlay.innerHTML = `<section class="duration-dialog" role="dialog" aria-modal="true" aria-labelledby="durationPickerTitle" aria-describedby="durationPickerHint">
    <header><h3 id="durationPickerTitle">Длительность процедуры</h3><p id="durationPickerHint">Выберите время с шагом 5 минут</p></header>
    <div class="duration-options" role="radiogroup" aria-label="Длительность"></div>
    <footer><button type="button" class="btn-ghost" data-duration-cancel>Отмена</button><button type="button" class="btn-primary" data-duration-apply>Применить</button></footer>
  </section>`;
  const list = overlay.querySelector('.duration-options');
  const apply = overlay.querySelector('[data-duration-apply]');
  const options = values.map(minutes => {
    const option = document.createElement('button');
    option.type = 'button';
    option.dataset.minutes = minutes;
    option.setAttribute('role', 'radio');
    option.innerHTML = `<span>${bookingDuration(minutes)}</span><span class="duration-check" aria-hidden="true">✓</span>`;
    option.addEventListener('click', () => { selected = minutes; update(); });
    list.append(option);
    return option;
  });
  const update = () => {
    options.forEach((option, index) => {
      const checked = Number(option.dataset.minutes) === selected;
      option.setAttribute('aria-checked', String(checked));
      option.tabIndex = checked || (!values.includes(selected) && index === 0) ? 0 : -1;
    });
    apply.disabled = !values.includes(selected);
  };
  update();
  document.body.append(overlay);
  const previousOverflow = document.body.style.overflow;
  document.body.style.overflow = 'hidden';
  // Родительская карточка остаётся открытой, но её элементы недоступны до закрытия picker.
  const siblings = [...document.body.children].filter(el => el !== overlay).map(el => [el, el.inert]);
  siblings.forEach(([el]) => { el.inert = true; });
  const activeOption = () => options.find(option => Number(option.dataset.minutes) === selected) || options[0];
  const focusOption = () => {
    const target = activeOption();
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: 'nearest' });
  };
  const close = () => {
    window.removeEventListener('keydown', onKey, true);
    document.removeEventListener('focusin', onFocus, true);
    overlay.remove();
    siblings.forEach(([el, inert]) => { el.inert = inert; });
    document.body.style.overflow = previousOverflow;
    if (trigger.isConnected) trigger.focus({ preventScroll: true });
  };
  const onFocus = event => {
    if (!overlay.contains(event.target)) focusOption();
  };
  const onKey = event => {
    if (event.key === 'Escape') {
      event.preventDefault(); event.stopImmediatePropagation(); close();
    } else if (event.key === 'Tab') {
      // Вложенный picker не должен запускать focus trap родительской карточки.
      event.preventDefault(); event.stopImmediatePropagation();
      const items = [activeOption(), overlay.querySelector('[data-duration-cancel]'), ...(!apply.disabled ? [apply] : [])].filter(Boolean);
      const index = items.indexOf(document.activeElement);
      items[(index + (event.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    } else if (event.target.matches('[data-minutes]') && ['ArrowDown', 'ArrowUp', 'ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) {
      event.preventDefault(); event.stopImmediatePropagation();
      const index = options.indexOf(event.target);
      const next = event.key === 'Home' ? 0 : event.key === 'End' ? options.length - 1
        : Math.max(0, Math.min(options.length - 1, index + (['ArrowDown', 'ArrowRight'].includes(event.key) ? 1 : -1)));
      selected = values[next]; update(); focusOption();
    }
  };
  overlay.querySelector('[data-duration-cancel]').addEventListener('click', close);
  overlay.addEventListener('click', event => { if (event.target === overlay) close(); });
  apply.addEventListener('click', () => {
    if (!values.includes(selected) || input.disabled) return;
    input.value = String(selected);
    enhanceDurationInputs(input.parentElement);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    close();
  });
  window.addEventListener('keydown', onKey, true);
  document.addEventListener('focusin', onFocus, true);
  focusOption();
}
