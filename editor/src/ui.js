// Thin wrapper around @material/web components so the UI library can be swapped in one place.
// Plain JS, zero runtime CDN dependencies.
import '@material/web/button/filled-button.js';
import '@material/web/button/filled-tonal-button.js';
import '@material/web/button/outlined-button.js';
import '@material/web/button/text-button.js';
import '@material/web/textfield/outlined-text-field.js';
import '@material/web/select/outlined-select.js';
import '@material/web/select/select-option.js';
import '@material/web/checkbox/checkbox.js';
import '@material/web/divider/divider.js';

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
export function mdButton({ label, variant = 'tonal', disabled = false, title, onClick }) {
  const tag =
    variant === 'filled' ? 'md-filled-button' :
    variant === 'outlined' ? 'md-outlined-button' :
    variant === 'text' ? 'md-text-button' :
    'md-filled-tonal-button';
  const node = document.createElement(tag);
  node.textContent = label;
  if (disabled) node.disabled = true;
  if (title) node.setAttribute('title', title);
  if (onClick) node.addEventListener('click', onClick);
  return node;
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
