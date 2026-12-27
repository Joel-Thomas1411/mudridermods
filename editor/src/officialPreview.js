// Official engine preview tab.
// Loads the real /game/custom page in an iframe with the current recipe as a
// draft, so the official game engine draws the course with its own ramps,
// jumps, trees and scenery.
// The draft uses its own storage key, so a finish in this preview never sets
// the creator-cleared mark used by publish.
// Sidebar models are saved under a side key for the same draft: the official
// page reads them and adds the models to its scene. The recipe is not changed.
const DRAFT_KEY = 'mr-editor-preview-draft';
const PROPS_PREFIX = 'mr-editor-props:';
const MODEL_MIME = 'application/x-mr-model';

export function createOfficialPreview({ host, store, getProps, onDropModel }) {
  let active = false;
  let frame = null;
  let msgEl = null;
  let dirty = true;
  let remountTimer = 0;

  const dropLayer = document.createElement('div');
  dropLayer.className = 'ed-official-drop';
  const dropText = document.createElement('span');
  dropText.textContent = 'Release to place the model in the official map';
  dropLayer.append(dropText);
  host.append(dropLayer);

  function setMessage(text) {
    if (!msgEl) {
      msgEl = document.createElement('div');
      msgEl.className = 'ed-viewport-msg';
      host.append(msgEl);
    }
    msgEl.textContent = text || '';
    msgEl.hidden = !text;
  }

  function unmount() {
    if (frame) {
      frame.remove();
      frame = null;
    }
    setMessage('');
  }

  function writeProps() {
    try {
      const props = typeof getProps === 'function' ? getProps() : [];
      localStorage.setItem(PROPS_PREFIX + DRAFT_KEY, JSON.stringify(props));
    } catch { /* props are optional */ }
  }

  function mount() {
    unmount();
    const { recipe, problems } = store.getState();
    if (problems && problems.length) {
      setMessage('Fix recipe errors to preview in the official engine.');
      return;
    }
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(recipe));
    } catch {
      setMessage('Storage is blocked, so the official preview cannot load the draft.');
      return;
    }
    writeProps();
    frame = document.createElement('iframe');
    frame.className = 'ed-official-frame';
    frame.title = 'Official game preview';
    // still=1 turns off the game's idle camera, so the view stays where it is.
    frame.src = `/game/custom?draft=${encodeURIComponent(DRAFT_KEY)}&still=1`;
    host.append(frame);
    dirty = false;
  }

  let prevRecipe = store.getState().recipe;
  store.subscribe(st => {
    if (st.recipe !== prevRecipe) {
      prevRecipe = st.recipe;
      dirty = true;
      if (active) mount();
    }
  });

  const hasModel = e => !!(e.dataTransfer && Array.from(e.dataTransfer.types || []).includes(MODEL_MIME));
  dropLayer.addEventListener('dragover', e => {
    if (!hasModel(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
    dropLayer.classList.add('is-over');
  });
  dropLayer.addEventListener('dragleave', () => dropLayer.classList.remove('is-over'));
  dropLayer.addEventListener('drop', async e => {
    if (!hasModel(e)) return;
    e.preventDefault();
    e.stopPropagation();
    dropLayer.classList.remove('is-over');
    host.classList.remove('is-model-drag');
    let payload = null;
    try { payload = JSON.parse(e.dataTransfer.getData(MODEL_MIME)); } catch { payload = null; }
    if (!payload || !payload.url || !payload.src) {
      setMessage('Could not read the dropped model.');
      return;
    }
    const rect = frame?.getBoundingClientRect();
    if (!frame || !rect) {
      setMessage('Wait for the official map to load, then drop again.');
      return;
    }
    const api = frame.contentWindow?.mrEditorAddModel;
    if (typeof api !== 'function') {
      setMessage('Wait for the official map to load, then drop again.');
      return;
    }
    const localX = e.clientX - rect.left;
    const localY = e.clientY - rect.top;
    let position = null;
    try {
      position = await api(payload.src, localX, localY);
    } catch {
      position = null;
    }
    if (!Array.isArray(position)) {
      setMessage('Drop on the ground to place the model.');
      return;
    }
    setMessage('');
    if (typeof onDropModel === 'function') onDropModel(payload, position);
  });

  return {
    setActive: on => {
      active = !!on;
      if (active) {
        if (dirty || !frame) mount();
      } else {
        unmount();
        host.classList.remove('is-model-drag');
        clearTimeout(remountTimer);
        remountTimer = 0;
      }
    },
    refresh: () => { if (active) mount(); },
    syncProps: () => writeProps(),
    setDragging: on => {
      if (!active) return;
      host.classList.toggle('is-model-drag', !!on);
      if (!on) dropLayer.classList.remove('is-over');
    },
    propsChanged: () => {
      dirty = true;
      if (!active) return;
      clearTimeout(remountTimer);
      remountTimer = setTimeout(() => { if (active) mount(); }, 250);
    },
  };
}
