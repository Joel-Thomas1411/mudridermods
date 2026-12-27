// Thin wrapper around @material/web components so the UI library can be swapped in one place.
// Plain JS, zero runtime CDN dependencies.
import '@material/web/button/filled-button.js';
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/iconbutton/icon-button.js';
import '@material/web/iconbutton/filled-tonal-icon-button.js';
import '@material/web/iconbutton/outlined-icon-button.js';
import '@material/web/slider/slider.js';
import '@material/web/switch/switch.js';
import '@material/web/chips/assist-chip.js';
import '@material/web/tabs/tabs.js';
import '@material/web/tabs/primary-tab.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/select/outlined-select.js';
import '@material/web/select/select-option.js';
import '@material/web/checkbox/checkbox.js';
import '@material/web/divider/divider.js';

// Small inline Material-style icons (static markup only, never user text).
const ICON_PATHS = {
  undo: 'M12.5 8c-2.65 0-5.05.99-6.9 2.6L2 7v9h9l-3.62-3.62c1.39-1.16 3.16-1.88 5.12-1.88 3.54 0 6.55 2.31 7.6 5.5l2.37-.78C21.08 11.03 17.15 8 12.5 8z',
  redo: 'M18.4 10.6C16.55 8.99 14.15 8 11.5 8c-4.65 0-8.58 3.03-9.96 7.22L3.9 16c1.05-3.19 4.05-5.5 7.6-5.5 1.95 0 3.73.72 5.12 1.88L13 16h9V7l-3.6 3.6z',
  fit: 'M4 4h6v2H6v4H4V4zm10 0h6v6h-2V6h-4V4zM4 14h2v4h4v2H4v-6zm14 0h2v6h-6v-2h4v-4z',
  follow: 'M12 2 4 20l8-4 8 4-8-18zm0 4.6 4.2 9.4L12 14l-4.2 2L12 6.6z',
  rotateL: 'M7.1 8.3 9 10.2V3h9v14h-9v-7.2L7.1 11.7 3 7.5l4.1-4.2 4.1 4.2-4.1.8z',
  rotateR: 'M16.9 8.3 15 10.2V3H6v14h9v-7.2l1.9 1.9L21 7.5l-4.1-4.2-4.1 4.2 4.1.8z',
  minus: 'M5 11h14v2H5z',
  plus: 'M11 5h2v6h6v2h-6v6h-2v-6H5v-2h6z',
  trash: 'M9 3h6l1 2h4v2H4V5h4l1-2zm-3 6h12l-1 12H7L6 9zm4 2v7h1v-7h-1zm3 0v7h1v-7h-1z',
  slope: 'M3 17 21 5v14H3v-2zm2-1.8V17h12.5L5 15.2z',
  turn: 'M6 20V9a5 5 0 0 1 5-5h5.5l-2.75-2.75L15.16 0 20 4.84l-4.84 4.84-1.41-1.41L16.5 5.5H11a3.5 3.5 0 0 0-3.5 3.5v11H6z',
  jump: 'M2 19c4 0 5-11 10-11s6 11 10 11h-3c-2.6 0-4-9-7-9s-4.4 9-7 9H2z',
  width: 'M3 12l4-4v3h10V8l4 4-4 4v-3H7v3l-4-4z',
  surface: 'M4 4h4v4H4V4zm6 0h4v4h-4V4zm6 0h4v4h-4V4zM4 10h4v4H4v-4zm6 0h4v4h-4v-4zm6 0h4v4h-4v-4zM4 16h4v4H4v-4zm6 0h4v4h-4v-4zm6 0h4v4h-4v-4z',
  cube: 'M12 2 3 7v10l9 5 9-5V7l-9-5zm0 2.3 6.2 3.4L12 11.1 5.8 7.7 12 4.3zM5 9.6l6 3.3v6.5l-6-3.3V9.6zm8 9.8v-6.5l6-3.3v6.5l-6 3.3z',
};

/** Build an inline SVG icon node from the static icon set. */
export function iconSvg(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('width', '24');
  svg.setAttribute('height', '24');
  svg.setAttribute('fill', 'currentColor');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICON_PATHS[name] || ICON_PATHS.cube);
  svg.append(path);
  return svg;
}

/**
 * Create a DOM element safely using textContent (never innerHTML for user strings).
 * @param {string} tag
 * @param {Record<string, any>} [props]
 * @param {...(Node|string|null|undefined|false)} children
 */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') node.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(node.style, v);
    else if (k.startsWith('on') && typeof v === 'function') node.addEventListener(k.slice(2).toLowerCase(), v);
    else if (v === true) node.setAttribute(k, '');
    else node.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    node.append(typeof c === 'string' || typeof c === 'number' ? document.createTextNode(String(c)) : c);
  }
  return node;
}

/**
 * Material 3 button wrapper.
 * @param {{ label: string, variant?: 'filled'|'tonal'|'outlined'|'text', disabled?: boolean, title?: string, onClick?: () => void }} opts
 */
export function mdButton({ label, variant = 'tonal', disabled = false, title, icon, onClick }) {
  const tag =
    variant === 'filled' ? 'md-filled-button' :
    variant === 'outlined' ? 'md-outlined-button' :
    variant === 'text' ? 'md-text-button' :
    'md-filled-tonal-button';
  const node = document.createElement(tag);
  node.textContent = label;
  if (icon) {
    const slot = document.createElement('span');
    slot.slot = 'icon';
    slot.className = 'ed-btn-icon';
    slot.append(iconSvg(icon));
    node.prepend(slot);
  }
  if (disabled) node.disabled = true;
  if (title) node.setAttribute('title', title);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

/**
 * Material 3 icon button wrapper (standard, outlined or filled tonal).
 * @param {{ icon: string, label: string, variant?: 'standard'|'outlined'|'tonal', disabled?: boolean, title?: string, onClick?: () => void }} opts
 */
export function mdIconButton({ icon, label, variant = 'standard', disabled = false, title, onClick }) {
  const tag =
    variant === 'tonal' ? 'md-filled-tonal-icon-button' :
    variant === 'outlined' ? 'md-outlined-icon-button' :
    'md-icon-button';
  const node = document.createElement(tag);
  node.setAttribute('aria-label', label);
  if (title) node.setAttribute('title', title);
  if (disabled) node.disabled = true;
  // md-icon-button uses its default slot (not slot="icon").
  const slot = document.createElement('span');
  slot.className = 'ed-icon-glyph';
  slot.append(iconSvg(icon));
  node.append(slot);
  if (onClick) node.addEventListener('click', onClick);
  return node;
}

/**
 * Material 3 slider wrapper. Values are numbers.
 * @param {{ label: string, value: number, min: number, max: number, step: number, disabled?: boolean, onInput?: (v: number) => void, onChange?: (v: number) => void }} opts
 */
export function mdSlider({ label, value, min, max, step, disabled = false, onInput, onChange }) {
  const node = document.createElement('md-slider');
  node.setAttribute('aria-label', label);
  node.min = min;
  node.max = max;
  node.step = step;
  node.value = value;
  if (disabled) node.disabled = true;
  if (onInput) node.addEventListener('input', () => onInput(Number(node.value)));
  if (onChange) node.addEventListener('change', () => onChange(Number(node.value)));
  return node;
}

/**
 * Material 3 switch wrapper.
 * @param {{ label: string, checked: boolean, onChange: (checked: boolean) => void }} opts
 */
export function mdSwitch({ label, checked, onChange }) {
  const sw = document.createElement('md-switch');
  sw.checked = !!checked;
  sw.setAttribute('aria-label', label);
  sw.addEventListener('change', () => onChange(sw.checked));
  return el('label', { class: 'ed-check ed-switch' }, sw, label);
}

/**
 * Material 3 outlined text/number field wrapper.
 * @param {{ label: string, value: string|number, type?: string, min?: number, max?: number, step?: number|string, maxLength?: number, supportingText?: string, onInput?: (val: string) => void, onChange?: (val: string) => void }} opts
 */
export function mdField({ label, value, type = 'text', min, max, step, maxLength, supportingText, onInput, onChange }) {
  const node = document.createElement('md-outlined-text-field');
  node.label = label;
  node.type = type;
  node.value = value === undefined || value === null ? '' : String(value);
  if (min !== undefined) node.setAttribute('min', String(min));
  if (max !== undefined) node.setAttribute('max', String(max));
  if (step !== undefined) node.setAttribute('step', String(step));
  if (maxLength !== undefined) node.setAttribute('maxlength', String(maxLength));
  if (supportingText) node.setAttribute('supporting-text', supportingText);
  if (onInput) node.addEventListener('input', () => onInput(node.value));
  if (onChange) node.addEventListener('change', () => onChange(node.value));
  return node;
}

/**
 * Material 3 outlined select wrapper.
 * @param {{ label: string, value: string, options: Array<{ value: string, label: string }>, onChange: (val: string) => void }} opts
 */
export function mdSelect({ label, value, options, onChange }) {
  const node = document.createElement('md-outlined-select');
  node.label = label;
  for (const opt of options) {
    const o = document.createElement('md-select-option');
    o.value = opt.value;
    if (opt.value === value) o.selected = true;
    const div = document.createElement('div');
    div.slot = 'headline';
    div.textContent = opt.label;
    o.append(div);
    node.append(o);
  }
  node.value = value;
  node.addEventListener('change', () => onChange(node.value));
  return node;
}

/**
 * Material 3 checkbox wrapper.
 * @param {{ label: string, checked: boolean, onChange: (checked: boolean) => void }} opts
 */
export function mdCheckbox({ label, checked, onChange }) {
  const box = document.createElement('md-checkbox');
  box.checked = !!checked;
  box.setAttribute('aria-label', label);
  box.addEventListener('change', () => onChange(box.checked));
  const row = el('label', { class: 'ed-check' }, box, label);
  return row;
}

export function mdDivider() {
  return document.createElement('md-divider');
}

/**
 * Material 3 tabs wrapper.
 * @param {{ tabs: string[], onChange: (index: number) => void }} opts
 */
export function mdTabs({ tabs, onChange }) {
  const node = document.createElement('md-tabs');
  node.setAttribute('aria-label', 'Editor panels');
  tabs.forEach((label, i) => {
    const tab = document.createElement('md-primary-tab');
    if (i === 0) tab.setAttribute('active', '');
    tab.textContent = label;
    node.append(tab);
  });
  node.addEventListener('change', () => onChange(node.activeTabIndex || 0));
  return node;
}
