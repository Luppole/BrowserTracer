/** Small form controls. Each returns a function that re-reads its value from the app. */

let ids = 0;

function row(parent: HTMLElement, label: string, control: HTMLElement, value?: HTMLElement) {
  const wrapper = document.createElement('div');
  wrapper.className = 'row';
  const text = document.createElement('label');
  text.textContent = label;
  control.id = text.htmlFor = `control-${++ids}`;
  wrapper.append(text, control);
  if (value) wrapper.append(value);
  parent.append(wrapper);
}

export interface SliderOptions {
  label: string;
  min: number;
  max: number;
  step: number;
  get(): number;
  set(value: number): void;
  format?(value: number): string;
}

export function slider(parent: HTMLElement, options: SliderOptions): () => void {
  const { label, min, max, step, get, set, format = (v) => v.toFixed(2) } = options;
  const input = document.createElement('input');
  input.type = 'range';
  Object.assign(input, { min: String(min), max: String(max), step: String(step) });
  const value = document.createElement('output');
  const refresh = () => {
    input.value = String(get());
    value.textContent = format(get());
    input.setAttribute('aria-valuetext', format(get()));
  };
  input.addEventListener('input', () => {
    set(input.valueAsNumber);
    refresh();
  });
  row(parent, label, input, value);
  refresh();
  return refresh;
}

export function select(
  parent: HTMLElement,
  label: string,
  choices: readonly (readonly [value: string, text: string])[],
  get: () => string,
  set: (value: string) => void,
): () => void {
  const input = document.createElement('select');
  for (const [value, text] of choices) input.add(new Option(text, value));
  const refresh = () => {
    input.value = get();
  };
  input.addEventListener('change', () => set(input.value));
  row(parent, label, input);
  refresh();
  return refresh;
}

export function color(
  parent: HTMLElement,
  label: string,
  get: () => string,
  set: (hex: string) => void,
): void {
  const input = document.createElement('input');
  input.type = 'color';
  input.value = get();
  input.addEventListener('input', () => set(input.value));
  row(parent, label, input);
}
