'use strict';
const M = window.PajoeFieldAgreements;
const byId = id => document.getElementById(id);
const {catalog, locations, insuredContacts, INTERNAL_KEY} = M;
const fieldSets = {supplemental: pdfFields, isaias: additionalAgreementFields.isaias, ale: additionalAgreementFields.ale};
const state = M.createState();
const ui = {copySelection: new Set(), pendingPlan: null, signing: {configured: null}, overlays: [], fits: true, aleQueued: false};

function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
}
const draft = (agreement = state.agreement) => M.ensureDraft(state, agreement, newId);
const agreementName = (agreement = state.agreement) => M.AGREEMENTS[agreement].name;
const make = (tag, value, className) => {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
};
function inputLabel(label, input) {
  const wrapper = make('label', label);
  wrapper.append(input);
  return wrapper;
}
let measureContext = null;
try { measureContext = document.createElement('canvas').getContext('2d'); } catch { measureContext = null; }
function measure(text, size) {
  if (!measureContext) return text.length * size * 0.56;
  measureContext.font = '700 ' + size + 'px Arial, Helvetica, sans-serif';
  return measureContext.measureText(text).width;
}
function oneYearLater(startDate) {
  if (!startDate) return '';
  const [year, month, day] = startDate.split('-');
  const nextYear = String(Number(year) + 1).padStart(4, '0');
  const nextDay = month === '02' && day === '29' ? '28' : day;
  return [nextYear, month, nextDay].join('-');
}

// ---------- New Client Info ----------
const insuranceFields = [['Insurance Company','Insurance carrier'],['Claim','Claim number'],['Policy','Policy number'],['Date of Loss','Date of loss'],['TYPE of Loss','Type of loss'],['Cov A','Coverage A'],['Cov B','Coverage B'],['Cov C','Coverage C'],['Cov D','Coverage D'],['Deductible','Deductible ($ or %)'],['Effective Dates','Policy start date'],['to','Policy end date']];
const mortgageFields = [['Mortgage Co','Mortgage company'],['Loan','Loan number'],['Status Current','Current?'],['Delinquent','Delinquent?'],['of Months','Months delinquent'],['last4','Last four of SSN (sample only)'],['Referred By','Referral source'],['Signed By','Public adjuster name'],['License No','Public adjuster license'],['Apprentice','Apprentice name'],['Apprentice Lic #','Apprentice license']];
const propertyFields = [['home built','Year built'],['Has the insured filed a claim before','Prior claim?'],['Material of roof','Roof material'],['Year','Roof age'],['Roof Tarped','Roof tarped?'],['Home stories','Stories'],['buy the home','Year purchased'],['Does the insured still have the broken or damaged items','Damaged items retained?'],['Are there slow drain issues or lines when using the washing machine','Slow drains?'],['Is there any water come up now or in in the pass in any area of the house','Water backup?'],['Are they in need of any of lines need to be snaked out How frequently','Lines snaked / frequency'],['Time','Approximate time of loss']];
const plumberFields = [['Plumbing Co Info','Plumber / company contact name'],['Plumbers Contact Phone','Plumber phone'],['Did the insured call a plumber','Plumber contacted?'],['Do they have an invoice','Plumber invoice available?']];
const mitigationFields = [['Company Name','Mitigation / remediation company or contact'],['Contact Phone','Mitigation / remediation phone'],['Did the insured call the mitigation company','Mitigation company contacted?'],['Do they have paperwork','Mitigation paperwork available?'],['Mold','Visible mold?']];
const referralFields = [['Name_3','Referral name'],['Phone','Referral phone']];

const store = key => M.isClientKey(key) ?
  {get: () => state.client.fields[key] || '', set: value => { state.client.fields[key] = value; }} :
  {get: () => draft().fields[key] || '', set: value => { draft().fields[key] = value; }};

function showFieldError(input, error, message) {
  input.setCustomValidity(message || '');
  input.setAttribute('aria-invalid', message ? 'true' : 'false');
  error.textContent = message || '';
  error.hidden = !message;
}
function attachMoney(input, error, read, write, key) {
  const validate = () => {
    const result = key === M.DEDUCTIBLE_KEY ? M.parseDeductible(input.value) : M.parseMoney(input.value);
    showFieldError(input, error, result.ok ? '' : result.error);
    return result;
  };
  input.value = read();
  if (input.value) validate();
  input.oninput = () => { write(input.value); if (input.getAttribute('aria-invalid') === 'true') validate(); };
  input.onblur = () => {
    const result = validate();
    if (result.ok && input.value !== result.value) { input.value = result.value; write(result.value); }
  };
}
function makeControl(key, read, write) {
  if (M.BINARY_KEYS.includes(key)) {
    const select = make('select');
    select.append(new Option('Select', ''), new Option('Yes', 'Yes'), new Option('No', 'No'));
    select.value = ['Yes', 'No'].includes(read()) ? read() : '';
    select.onchange = () => write(select.value);
    return {control: select};
  }
  const input = make('input');
  input.dataset.key = key;
  if ([...M.MONEY_KEYS, M.DEDUCTIBLE_KEY].includes(key)) {
    input.type = 'text';
    input.inputMode = 'decimal';
    input.autocomplete = 'off';
    input.maxLength = 24;
    const error = make('span', '', 'field-error');
    error.id = 'err-' + key.replace(/\W+/g, '-');
    error.setAttribute('role', 'alert');
    error.hidden = true;
    input.setAttribute('aria-describedby', error.id);
    attachMoney(input, error, read, write, key);
    return {control: input, error};
  }
  input.maxLength = 160;
  if (key.startsWith('Email')) input.type = 'email';
  if (M.PHONE_KEYS.includes(key)) {
    input.type = 'tel';
    input.autocomplete = 'off';
    input.maxLength = 40;
  }
  if (M.DATE_KEYS.includes(key)) input.type = 'date';
  input.value = read();
  input.oninput = () => write(input.value);
  if (M.PHONE_KEYS.includes(key)) {
    input.onblur = () => {
      const formatted = M.formatPhone(input.value);
      if (formatted !== input.value) { input.value = formatted; write(formatted); }
    };
  }
  return {control: input};
}
function fieldFor(key, label, hooks = {}) {
  const s = store(key);
  const {control, error} = makeControl(key, s.get, value => { s.set(value); hooks.onChange?.(value, control); });
  control.setAttribute('aria-label', label); // stable name: excludes the contact prefix and current value
  const field = make('label');
  field.append(make('span', label));
  if (hooks.prefix) {
    const box = make('span', undefined, 'contact-box');
    box.append(hooks.prefix, control);
    field.append(box);
  } else field.append(control);
  if (error) field.append(error);
  return {field, control};
}
function legend(text, scope) {
  const node = make('legend', text + ' ');
  node.append(make('span', scope === 'client' ? 'All agreements' : agreementName(), scope === 'client' ? 'scope-tag' : 'scope-tag claim'));
  return node;
}
function fieldset(text, scope, ...children) {
  const node = make('fieldset');
  node.append(legend(text, scope), ...children);
  return node;
}
function renderForm() {
  const d = draft();
  // Policyholders (shared)
  const policyGrid = make('div', undefined, 'fields');
  const prefixes = new Map();
  const updatePrefixes = insured => {
    const firstName = state.client.fields[insured.name]?.trim().split(/\s+/)[0];
    for (const key of [insured.email, insured.phone]) {
      const prefix = prefixes.get(key);
      prefix.textContent = firstName ? firstName + ' -' : '';
      prefix.hidden = !firstName;
    }
  };
  for (const insured of insuredContacts) {
    const row = make('div', undefined, 'fields policyholder-row');
    for (const key of [insured.email, insured.phone]) {
      const prefix = make('span', undefined, 'contact-prefix');
      prefix.setAttribute('aria-hidden', 'true');
      prefixes.set(key, prefix);
    }
    row.append(
      fieldFor(insured.name, insured.label + ' name', {onChange: () => updatePrefixes(insured)}).field,
      fieldFor(insured.email, insured.label + ' email', {prefix: prefixes.get(insured.email)}).field,
      fieldFor(insured.phone, insured.label + ' phone number', {prefix: prefixes.get(insured.phone)}).field
    );
    policyGrid.append(row);
  }
  const addressRow = make('div', undefined, 'fields policyholder-row');
  let defaultLoss;
  const mailing = fieldFor('Mailing Address', 'Mailing address', {onChange: value => {
    if (state.client.sameAddress) defaultLoss.control.value = state.client.fields['Claim Address'] = value;
  }});
  defaultLoss = fieldFor('Claim Address', 'Default loss address');
  defaultLoss.control.readOnly = state.client.sameAddress;
  const same = make('input');
  same.type = 'checkbox';
  same.checked = state.client.sameAddress;
  same.onchange = () => {
    state.client.sameAddress = same.checked;
    defaultLoss.control.readOnly = same.checked;
    if (same.checked) defaultLoss.control.value = state.client.fields['Claim Address'] = state.client.fields['Mailing Address'] || '';
  };
  const toggle = make('label', undefined, 'address-toggle');
  toggle.append(same, document.createTextNode('Same as mailing address'));
  const lossWrap = make('div');
  lossWrap.append(defaultLoss.field, toggle);
  addressRow.append(mailing.field, lossWrap);
  policyGrid.append(addressRow);
  insuredContacts.forEach(updatePrefixes);

  // Insurance & loss (this claim)
  const insuranceGrid = make('div', undefined, 'fields');
  const override = make('div', undefined, 'loss-override policyholder-row');
  const overrideBox = make('input');
  overrideBox.type = 'checkbox';
  overrideBox.checked = d.lossOverride;
  const overrideToggle = make('label', undefined, 'address-toggle');
  overrideToggle.append(overrideBox, document.createTextNode('Different loss address for this claim'));
  const overrideInput = make('input');
  overrideInput.maxLength = 160;
  overrideInput.value = d.lossAddress;
  overrideInput.oninput = () => { draft().lossAddress = overrideInput.value; };
  const overrideField = inputLabel('Loss address for this claim', overrideInput);
  const defaultNote = make('p', undefined, 'hint');
  const refreshOverride = () => {
    overrideField.hidden = !draft().lossOverride;
    defaultNote.hidden = draft().lossOverride;
    defaultNote.textContent = 'Loss address: ' + (state.client.fields['Claim Address'] || 'default loss address (not entered yet)');
  };
  overrideBox.onchange = () => {
    draft().lossOverride = overrideBox.checked;
    if (overrideBox.checked && !draft().lossAddress) overrideInput.value = draft().lossAddress = state.client.fields['Claim Address'] || '';
    refreshOverride();
  };
  refreshOverride();
  override.append(overrideToggle, defaultNote, overrideField);
  insuranceGrid.append(override);
  let coverageRow;
  let policyEnd;
  for (const [key, label] of insuranceFields) {
    const hooks = key === 'Effective Dates' ? {onChange: value => { policyEnd.value = draft().fields.to = oneYearLater(value); }} : {};
    const {field, control} = fieldFor(key, label, hooks);
    if (key === 'to') policyEnd = control;
    if (/^Cov [A-D]$/.test(key)) {
      if (!coverageRow) { coverageRow = make('div', undefined, 'coverage-row'); insuranceGrid.append(coverageRow); }
      coverageRow.append(field);
    } else insuranceGrid.append(field);
  }

  const mortgageGrid = make('div', undefined, 'fields');
  for (const [key, label] of mortgageFields) mortgageGrid.append(fieldFor(key, label).field);

  const propertyGrid = make('div', undefined, 'fields');
  for (const [key, label] of propertyFields) propertyGrid.append(fieldFor(key, label).field);
  for (const [title, fields] of [['Plumber', plumberFields], ['Mitigation / Remediation', mitigationFields]]) {
    const group = make('fieldset', undefined, 'trade-group');
    const grid = make('div', undefined, 'fields');
    for (const [key, label] of fields) grid.append(fieldFor(key, label).field);
    group.append(make('legend', title), grid);
    propertyGrid.append(group);
  }

  const referralGrid = make('div', undefined, 'fields');
  for (const [key, label] of referralFields) referralGrid.append(fieldFor(key, label).field);

  const internal = make('textarea');
  internal.id = 'internalNotes';
  internal.rows = 6;
  internal.maxLength = 4000;
  internal.placeholder = 'Client comments, follow-up tasks and anything that must not appear on the agreement.';
  internal.value = d.internalNotes;
  internal.oninput = () => { draft().internalNotes = internal.value; };
  const internalField = inputLabel('Internal follow-up notes', internal);
  internalField.className = 'internal-claim-notes';
  const hint = make('span', 'Internal only. Never shown in the preview, printed, or sent for signature.', 'hint');
  hint.id = 'internalNotesHint';
  internal.setAttribute('aria-describedby', hint.id);
  internalField.append(hint);
  const internalGrid = make('div', undefined, 'fields');
  internalGrid.append(internalField);

  byId('form').replaceChildren(
    fieldset('Policyholders', 'client', policyGrid),
    fieldset('Insurance & loss', 'claim', insuranceGrid),
    fieldset('Mortgage & adjuster', 'client', mortgageGrid),
    fieldset('Property & inspection', 'claim', propertyGrid),
    fieldset('Referral', 'client', referralGrid),
    fieldset('Internal follow-up', 'claim', internalGrid)
  );
}

// ---------- views ----------
function currentView() {
  return ['intake', 'damage', 'review'].find(name => !byId(name).hidden) || 'intake';
}
function focusMoneyError(error) {
  const target = error.key === 'roughEstimate' ? byId('roughEstimate') : document.querySelector(`[data-key="${CSS.escape(error.key)}"]`);
  if (!target) return;
  target.dispatchEvent(new Event('blur'));
  target.focus();
  target.reportValidity?.();
}
function setView(view) {
  if (view === 'review') {
    const errors = M.moneyErrors(state, state.agreement);
    if (errors.length) {
      setView(errors[0].view);
      focusMoneyError(errors[0]);
      return;
    }
  }
  for (const name of ['intake', 'damage', 'review']) byId(name).hidden = view !== name;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.view === view) button.setAttribute('aria-current', 'step');
    else button.removeAttribute('aria-current');
  }
  if (view === 'intake') renderForm();
  if (view === 'damage') renderDamage();
  if (view === 'review') { byId('signStatus').textContent = ''; renderPacket(); }
  renderAle();
  window.scrollTo(0, 0);
}

// ---------- damage scope ----------
const selectedComponents = new Set();
function refreshSelection() {
  for (const tile of byId('catalog').querySelectorAll('button')) {
    tile.setAttribute('aria-checked', selectedComponents.has(tile.dataset.component));
  }
  const custom = M.singleLine(byId('customComponent').value);
  const count = selectedComponents.size + Number(Boolean(custom) && !selectedComponents.has(custom));
  const button = byId('addSelected');
  button.disabled = !count;
  button.textContent = count ? 'Add selected damage (' + count + ')' : 'Add selected damage';
}
function clearSelection() {
  selectedComponents.clear();
  refreshSelection();
  byId('addStatus').textContent = '';
}
function toggleComponent(component) {
  if (selectedComponents.has(component)) selectedComponents.delete(component);
  else selectedComponents.add(component);
  byId('addStatus').textContent = '';
  refreshSelection();
}
function addDamage(components) {
  const picker = byId('location');
  const location = picker.value === 'custom' ? byId('customLocation').value.trim() : picker.value;
  if (!location) {
    byId('addStatus').textContent = 'Enter the location name first.';
    byId('customLocation').focus();
    return false;
  }
  const area = state.area;
  const lines = draft().lines;
  let added = 0;
  for (const component of components) {
    if (lines.some(line => line.area === area && line.location === location && line.component.toLowerCase() === component.toLowerCase())) continue;
    lines.push({area, location, component, observed: ''});
    added++;
  }
  for (const component of components) selectedComponents.delete(component);
  refreshSelection();
  byId('addStatus').textContent = added ? added + ' added to ' + location + '.' : 'Already in the scope for ' + location + '.';
  renderLines();
  return true;
}
function addDrag(tile, component) {
  let gesture;
  tile.onpointerdown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    gesture = {id: event.pointerId, x: event.clientX, y: event.clientY};
    tile.setPointerCapture(event.pointerId);
  };
  tile.onpointermove = event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.ghost && Math.hypot(event.clientX - gesture.x, event.clientY - gesture.y) < 10) return;
    if (!gesture.ghost) {
      gesture.ghost = make('div', component, 'ghost');
      document.body.append(gesture.ghost);
      byId('drop').classList.add('dragging');
    }
    gesture.ghost.style.left = (event.clientX + 12) + 'px';
    gesture.ghost.style.top = (event.clientY + 12) + 'px';
  };
  function finish(event) {
    if (gesture?.id !== event.pointerId) return;
    const dragged = Boolean(gesture.ghost);
    gesture.ghost?.remove();
    gesture = undefined;
    byId('drop').classList.remove('dragging');
    if (event.type !== 'pointerup') return;
    if (!dragged) toggleComponent(component);
    else if (byId('drop').contains(document.elementFromPoint(event.clientX, event.clientY))) addDamage([component]);
  }
  tile.onpointerup = tile.onpointercancel = tile.onlostpointercapture = finish;
  tile.onclick = event => { if (event.detail === 0) toggleComponent(component); };
}
function renderDamage() {
  const {area} = state;
  for (const button of document.querySelectorAll('[data-area]')) button.setAttribute('aria-pressed', button.dataset.area === area);
  byId('locationLabel').textContent = area === 'Interior' ? 'Room' : 'Exterior location';
  byId('location').replaceChildren(...locations[area].map(name => new Option(name, name)), new Option('Custom location…', 'custom'));
  byId('customLabel').hidden = true;
  byId('addAreaOnly').hidden = true;
  byId('customComponent').value = '';
  byId('customLocation').value = '';
  byId('catalog').replaceChildren(...catalog[area].map(component => {
    const names = {'Ceiling drywall': 'Ceiling drywall', 'Wall drywall': 'Walls / drywall'};
    const button = make('button', names[component] || component);
    button.dataset.component = component;
    button.setAttribute('role', 'checkbox');
    addDrag(button, component);
    return button;
  }));
  const d = draft();
  roughEstimateInput.value = d.roughEstimate;
  showFieldError(roughEstimateInput, byId('roughEstimateError'), '');
  if (d.roughEstimate) validateRoughEstimate();
  publicNotesInput.value = d.publicNotes;
  updateNotesFit();
  clearSelection();
  renderLines();
}
function renderLines() {
  byId('scopeTitle').textContent = state.area + ' scope';
  const lines = draft().lines;
  const rows = lines.filter(line => line.area === state.area).map(line => {
    const row = make('div', undefined, 'scope-line');
    const heading = make('div', undefined, 'row-head');
    const remove = make('button', 'Remove');
    remove.setAttribute('aria-label', 'Remove ' + [line.component, line.location].filter(Boolean).join(' at '));
    remove.onclick = () => { lines.splice(lines.indexOf(line), 1); renderLines(); };
    heading.append(make('strong', [line.location, line.component].filter(Boolean).join(' · ')), remove);
    const notes = make('textarea');
    notes.maxLength = 500; notes.rows = 2; notes.value = line.observed;
    notes.oninput = () => { line.observed = notes.value; renderDescription(); };
    const label = inputLabel('Observed condition', notes);
    label.className = 'note';
    row.append(heading, label);
    return row;
  });
  byId('lines').replaceChildren(...(rows.length ? rows : [make('p', 'Select damage areas and add them, or drop a component here.')]));
  renderDescription();
}
const descriptionInput = byId('damageDescription');
function renderDescription() {
  const d = draft();
  if (!d.descriptionEdited || document.activeElement !== descriptionInput) descriptionInput.value = M.damageDescription(d);
  byId('regenerateDescription').disabled = !d.descriptionEdited;
  byId('descriptionStatus').textContent = d.descriptionEdited ?
    'Edited for this claim. Scope changes will not replace it.' :
    'Written from the damage scope. Edit it to use your own wording.';
}
descriptionInput.oninput = () => { M.editDescription(draft(), descriptionInput.value); renderDescription(); };
byId('regenerateDescription').onclick = () => {
  M.regenerateDescription(draft());
  renderDescription();
  descriptionInput.focus();
};
const roughEstimateInput = byId('roughEstimate');
function validateRoughEstimate() {
  const result = M.parseMoney(roughEstimateInput.value);
  showFieldError(roughEstimateInput, byId('roughEstimateError'), result.ok ? '' : result.error);
  return result;
}
roughEstimateInput.oninput = () => {
  draft().roughEstimate = roughEstimateInput.value;
  if (roughEstimateInput.getAttribute('aria-invalid') === 'true') validateRoughEstimate();
};
roughEstimateInput.onblur = () => {
  const result = validateRoughEstimate();
  if (result.ok && roughEstimateInput.value !== result.value) roughEstimateInput.value = draft().roughEstimate = result.value;
};
const publicNotesInput = byId('publicNotes');
function updateNotesFit() {
  const text = publicNotesInput.value;
  const status = byId('publicNotesFit');
  if (!text.trim()) { status.textContent = 'Prints on page 3 under “Can you give some additional notes or comments about this claim?”'; status.classList.remove('warn'); return; }
  const layout = M.layoutText(text, M.RECTS.notesPage3, 'notes', measure);
  status.textContent = layout.fits ? 'Fits on page 3 (' + text.length.toLocaleString('en-US') + ' / 3,000 characters).' :
    'Too long for page 3 — shorten these notes before printing or signing.';
  status.classList.toggle('warn', !layout.fits);
}
publicNotesInput.oninput = () => { draft().publicNotes = publicNotesInput.value; updateNotesFit(); };

// ---------- review ----------
function renderPacket() {
  const agreement = state.agreement;
  const values = M.packetValues(state, agreement);
  const overlays = M.buildOverlays(values, fieldSets[agreement], measure);
  ui.overlays = overlays;
  const directory = M.AGREEMENTS[agreement].directory;
  const pages = fieldSets[agreement].map((_, index) => {
    const paper = make('article', undefined, 'paper');
    paper.setAttribute('aria-label', 'Contract page ' + (index + 1));
    const image = make('img');
    image.src = directory + '/' + (index + 1) + '.png'; image.alt = 'Original agreement page ' + (index + 1);
    paper.append(image, make('div', 'TEST DRAFT', 'watermark'));
    for (const overlay of overlays.filter(o => o.page === index)) {
      const [x1, y1, x2, y2] = overlay.rect;
      const node = make('div', overlay.lines.join('\n'), 'overlay ' + overlay.mode + (overlay.fits ? '' : ' overlong'));
      node.dataset.key = overlay.key;
      node.style.left = (100 * x1 / 612) + '%';
      node.style.top = (100 * y1 / 792) + '%';
      node.style.width = (100 * (x2 - x1) / 612) + '%';
      node.style.height = (100 * (y2 - y1) / 792) + '%';
      node.style.fontSize = (overlay.size / M.PT_PER_CQW) + 'cqw';
      node.style.lineHeight = String(overlay.lh);
      paper.append(node);
    }
    return paper;
  });
  byId('packet').replaceChildren(...pages);
  const overflow = [...new Set(overlays.filter(o => !o.fits).map(o => o.label + ' (page ' + (o.page + 1) + ')'))];
  ui.fits = overflow.length === 0;
  const fit = byId('packetFit');
  fit.hidden = ui.fits;
  fit.textContent = ui.fits ? '' : 'This text does not fit on the agreement: ' + overflow.join(', ') + '. Shorten it before printing or signing.';
  byId('reviewAgreement').textContent = agreementName(agreement) + ' agreement';
  byId('print').disabled = !ui.fits;
  byId('download').disabled = !ui.fits;
  byId('downloadStatus').textContent = '';
  renderSigning();
}
function fitPacketText() { return ui.fits; }
function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
byId('download').onclick = async () => {
  const status = byId('downloadStatus');
  if (!fitPacketText()) return;
  const agreement = state.agreement;
  const button = byId('download');
  button.disabled = true;
  status.textContent = 'Preparing the PDF…';
  try {
    const overlays = ui.overlays.map(o => ({page: o.page, rect: o.rect, lines: o.lines, size: o.size, lh: o.lh, align: o.align}));
    const bad = M.unsupportedCharacters(JSON.stringify(overlays));
    if (bad.length) { status.textContent = 'These characters cannot be placed in the PDF: ' + bad.join(' ') + '.'; return; }
    const response = await fetch('api/export/pdf', {
      method: 'POST', credentials: 'same-origin', cache: 'no-store',
      headers: {'Content-Type': 'application/json'}, body: JSON.stringify({agreement, overlays})
    });
    if (!response.ok) {
      status.textContent = response.status === 403 ? 'Your session expired — unlock the page again.' :
        response.status === 422 ? 'Some text does not fit on the agreement.' : 'The PDF could not be created (' + response.status + ').';
      return;
    }
    const insured = (state.client.fields['Insured Name 1'] || '').trim().replace(/[^A-Za-z0-9 -]/g, '').replace(/\s+/g, '-');
    const name = ['PAJOE', M.AGREEMENTS[agreement].name.replace(/[^A-Za-z0-9]+/g, '-').replace(/-+$/, ''), insured].filter(Boolean).join('_') + '.pdf';
    downloadBlob(await response.blob(), name);
    status.textContent = agreementName(agreement) + ' PDF downloaded.';
  } catch {
    status.textContent = 'The PDF could not be created. Check the connection and try again.';
  } finally {
    button.disabled = !ui.fits;
  }
};
byId('print').onclick = async () => {
  await Promise.all([...byId('packet').querySelectorAll('img')].map(image => image.decode().catch(() => null)));
  if (!fitPacketText()) return;
  const title = document.title;
  const insured = (state.client.fields['Insured Name 1'] || '').trim();
  document.title = ['PAJOE', agreementName(), insured].filter(Boolean).join(' - ');
  window.addEventListener('afterprint', () => { document.title = title; }, {once: true});
  window.print();
};

// ---------- e-signature ----------
async function api(name, body) {
  const response = await fetch('api/signing/' + name, {
    method: 'POST', credentials: 'same-origin', cache: 'no-store',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body || {})
  });
  let data = {};
  try { data = await response.json(); } catch { data = {}; }
  return {ok: response.ok, status: response.status, data};
}
async function sha256(text) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function signers() {
  const f = state.client.fields;
  const list = [];
  for (const insured of insuredContacts) {
    const name = (f[insured.name] || '').trim();
    if (!name) continue;
    list.push({name, email: (f[insured.email] || '').trim()});
  }
  return list;
}
const PROVIDER_LABELS = {Completed: 'Signed — confirmed by BoldSign', InProgress: 'Sent — waiting for signature (confirmed by BoldSign)', WaitingForOthers: 'Sent — waiting for other signers (confirmed by BoldSign)', NeedsAttention: 'Sent — needs attention in BoldSign', Declined: 'Declined by signer', Expired: 'Expired', Revoked: 'Revoked', SendFailed: 'BoldSign could not send it'};
function entryText(entry) {
  const head = 'v' + entry.version + ' · ' + (entry.mode === 'email' ? 'Email' : 'In person') + ' · ';
  const checked = entry.checkedAt ? ' (checked ' + entry.checkedAt + ')' : '';
  if (entry.state === 'sending') return head + 'Submitting…';
  if (entry.state === 'failed') return head + 'Not sent — ' + entry.error + ' The reviewed version is kept; you can retry it.';
  if (entry.state === 'conflict') return head + 'This version was already reserved with different content. Edit the agreement to create a new version.';
  if (entry.state === 'uncertain') return head + 'Outcome unknown — BoldSign may have received it. It will not be sent again; check status to confirm.' + checked;
  if (entry.state === 'reserved') return head + 'Being submitted — check status shortly.' + checked;
  if (entry.state === 'sent' && entry.providerStatus) return head + (PROVIDER_LABELS[entry.providerStatus] || entry.providerStatus) + checked;
  return head + 'Accepted by BoldSign for processing — not confirmed as sent yet.' + checked;
}
function errorMessage(result) {
  const code = result.data && result.data.error;
  if (code === 'not_configured') return 'E-signature is not connected.';
  if (code === 'does_not_fit') return 'some text does not fit on the agreement.';
  if (code === 'unsupported_characters') return 'some characters cannot be placed in the PDF.';
  if (code === 'provider_rejected') return 'BoldSign rejected the request.';
  if (code === 'store_unavailable') return 'the request could not be recorded, so nothing was sent.';
  if (result.status === 403) return 'your session expired — unlock the page again.';
  return 'the request failed (' + result.status + ').';
}
const requestKey = entry => ({agreement: entry.snapshot.agreement, draftId: entry.snapshot.draftId, version: entry.version});
function applyServerState(entry, data) {
  if (data.documentId) entry.documentId = data.documentId;
  if (data.providerStatus) entry.providerStatus = data.providerStatus;
  if (['accepted', 'sent', 'uncertain', 'reserved'].includes(data.state)) entry.state = data.state;
  if (data.state === 'rejected') { entry.state = 'failed'; entry.error = 'BoldSign rejected the request.'; }
}
function scheduleCheck(entry, agreement, delay) {
  setTimeout(() => {
    if (entry.state === 'accepted' || entry.state === 'reserved' || entry.state === 'uncertain') checkStatus(entry, agreement, true);
  }, delay);
}
async function submitEntry(entry, agreement) {
  entry.state = 'sending';
  renderSigning();
  let result;
  try {
    result = await api('send', {...entry.snapshot, snapshotHash: entry.snapshotHash});
  } catch {
    // No answer: the server may or may not have submitted it. Never assume it failed.
    result = null;
  }
  if (!result) entry.state = 'uncertain';
  else if (result.status === 409) entry.state = 'conflict';
  else if (result.data && result.data.state) {
    applyServerState(entry, result.data);
    // The send response carries the first signer's link only.
    if (entry.mode === 'onsite' && result.data.signLink) {
      entry.signLinks[0] = result.data.signLink;
      window.open(entry.signLinks[0], '_blank', 'noopener');
    }
  } else {
    entry.state = 'failed';
    entry.error = errorMessage(result);
  }
  if (entry.state !== 'failed' && entry.state !== 'conflict' && entry.state !== 'sent') scheduleCheck(entry, agreement, 4000);
  if (state.agreement === agreement) renderSigning();
}
async function requestSignature(mode) {
  const status = byId('signStatus');
  if (!fitPacketText() || ui.signing.configured !== true) return;
  const list = signers();
  if (!list.length) { status.textContent = 'Enter the first insured name in New Client Info.'; return; }
  const missing = list.find(s => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s.email));
  if (missing) { status.textContent = 'Enter a valid email for ' + missing.name + ' (BoldSign identifies each signer by email).'; return; }
  const agreement = state.agreement;
  const content = M.signingContent(agreement, draft().id, list, ui.overlays);
  const bad = M.unsupportedCharacters(JSON.stringify(content));
  if (bad.length) { status.textContent = 'These characters cannot be placed in the signing PDF: ' + bad.join(' ') + '.'; return; }
  const contentHash = await sha256(M.canonicalContent(content));
  const history = state.sends[agreement];
  const last = history[history.length - 1];
  let entry;
  if (last && last.contentHash === contentHash && last.mode === mode) {
    if (last.state !== 'failed') { status.textContent = 'v' + last.version + ' already exists for this exact agreement. Check its status below.'; return; }
    entry = last; // retry the identical frozen snapshot (same version, same reservation)
  } else {
    const version = history.reduce((max, item) => Math.max(max, item.version), 0) + 1;
    const snapshot = M.deepFreeze({...content, version, mode});
    entry = {version, mode, contentHash, snapshot, snapshotHash: await sha256(M.canonicalSnapshot(snapshot)), state: 'sending', documentId: '', providerStatus: '', signLinks: []};
    history.push(entry);
  }
  status.textContent = '';
  await submitEntry(entry, agreement);
}
async function checkStatus(entry, agreement, quiet) {
  const result = await api('status', requestKey(entry)).catch(() => null);
  if (result && result.ok && result.data.state) {
    applyServerState(entry, result.data);
    entry.checkedAt = new Date().toLocaleTimeString('en-US', {hour: 'numeric', minute: '2-digit', timeZone: 'America/New_York'});
  } else if (result && result.status === 404 && entry.state === 'uncertain') {
    // The server never recorded this version, so it was not sent; retrying is safe.
    entry.state = 'failed';
    entry.error = 'the request never reached the server.';
  } else if (!quiet) byId('signStatus').textContent = 'Could not check the status: ' + (result ? errorMessage(result) : 'no connection.');
  if (state.agreement === agreement) renderSigning();
}
// Opens one signer's session for an already-sent request. Only the protected link endpoint is
// called, so neither opening nor retrying can submit another document.
async function openSigning(entry, agreement, action) {
  const cached = entry.signLinks[action.index];
  if (cached) { window.open(cached, '_blank', 'noopener'); return; }
  const tab = window.open('', '_blank');
  const result = await api('link', {...requestKey(entry), signer: action.index}).catch(() => null);
  if (result && result.ok && result.data.signLink) {
    applyServerState(entry, result.data);
    entry.signLinks[action.index] = result.data.signLink;
    if (tab) { tab.opener = null; tab.location.href = result.data.signLink; } else window.open(result.data.signLink, '_blank', 'noopener');
  } else {
    if (tab) tab.close();
    if (result && result.data && result.data.state) applyServerState(entry, result.data);
    byId('signStatus').textContent = 'The signing session for ' + action.name + ' is not ready yet. Try “' + action.label + '” again in a few seconds — the request will not be sent again.';
  }
  if (state.agreement === agreement) renderSigning();
}
function renderSigning() {
  const agreement = state.agreement;
  const configured = ui.signing.configured;
  const setup = byId('signingSetup');
  setup.textContent = configured === true ? 'E-signature: BoldSign connected.' :
    configured === false ? 'E-signature is not connected yet, so nothing can be sent. Download PDF and Print still work.' :
    configured === 'error' ? 'Could not check the e-signature setup. Nothing has been sent.' : 'Checking e-signature setup…';
  for (const button of document.querySelectorAll('[data-sign]')) button.disabled = configured !== true || !ui.fits;
  const history = state.sends[agreement];
  byId('sendHistory').replaceChildren(...history.map(entry => {
    const item = make('li', entryText(entry));
    const actions = make('span', undefined, 'history-actions');
    if (['accepted', 'sent', 'uncertain', 'reserved'].includes(entry.state)) {
      const check = make('button', 'Check status');
      check.type = 'button';
      check.onclick = () => checkStatus(entry, agreement);
      actions.append(check);
    }
    for (const action of M.signingActions(entry)) {
      const open = make('button', action.label);
      open.type = 'button';
      open.onclick = () => openSigning(entry, agreement, action);
      actions.append(open);
    }
    if (entry.state === 'failed') {
      const retry = make('button', 'Retry');
      retry.type = 'button';
      retry.onclick = () => submitEntry(entry, agreement);
      actions.append(retry);
    }
    if (actions.childNodes.length) item.append(actions);
    return item;
  }));
  const last = history[history.length - 1];
  if (last && ui.overlays.length && crypto.subtle) {
    const content = M.signingContent(agreement, draft(agreement).id, signers(), ui.overlays);
    sha256(M.canonicalContent(content)).then(hash => {
      if (state.agreement !== agreement) return;
      const note = hash === last.contentHash ? '' : 'Edited since v' + last.version + ' — sending again creates v' + (last.version + 1) + '.';
      byId('signStatus').dataset.edited = note;
      if (note && !byId('signStatus').textContent) byId('signStatus').textContent = note;
    });
  }
}
document.querySelectorAll('[data-sign]').forEach(button => button.onclick = () => requestSignature(button.dataset.sign));
async function loadSigningConfig() {
  try {
    const result = await api('config');
    ui.signing.configured = result.ok ? Boolean(result.data.configured) : 'error';
  } catch {
    ui.signing.configured = 'error';
  }
  if (!byId('review').hidden) renderSigning();
}

// ---------- ALE link ----------
function renderAle() {
  const select = byId('aleSource');
  select.value = state.aleLink;
  const source = state.aleLink ? state.drafts[state.aleLink] : null;
  byId('aleCopy').hidden = !state.aleLink;
  const plan = ui.pendingPlan;
  byId('aleReview').hidden = !plan;
  if (!state.aleLink) return;
  const ale = state.drafts.ale;
  byId('copyChoices').replaceChildren(...M.COPY_CHOICES.map(choice => {
    const value = M.choiceValue(source, choice);
    const empty = M.choiceEmpty(value, choice);
    const label = make('label', undefined, 'copy-choice' + (empty ? ' empty' : ''));
    const box = make('input');
    box.type = 'checkbox';
    box.value = choice.id;
    box.disabled = empty;
    box.checked = !empty && ui.copySelection.has(choice.id);
    box.onchange = () => {
      if (box.checked) ui.copySelection.add(choice.id); else ui.copySelection.delete(choice.id);
      ui.pendingPlan = null;
      renderAle();
    };
    const text = make('span', choice.label);
    const current = ale ? M.summarizeChoice(M.choiceValue(ale, choice), choice) : '';
    text.append(make('small', empty ? 'Nothing to copy' : M.summarizeChoice(value, choice)));
    if (current) text.append(make('small', 'ALE now: ' + current, 'current'));
    label.append(box, text);
    return label;
  }));
  const selected = [...ui.copySelection].filter(id => !M.choiceEmpty(M.choiceValue(source, M.COPY_CHOICES.find(c => c.id === id)), M.COPY_CHOICES.find(c => c.id === id)));
  byId('copyToAle').disabled = !source || !selected.length;
  if (plan) {
    const fresh = M.planCopy(source, draft('ale'), plan.map(item => item.id));
    ui.pendingPlan = fresh;
    const head = make('div', undefined, 'review-row head');
    head.append(make('span', 'Detail'), make('span', 'Current ALE value'), make('span', 'Incoming from ' + agreementName(state.aleLink)));
    byId('aleReviewRows').replaceChildren(head, ...fresh.filter(item => item.conflict).map(item => {
      const row = make('div', undefined, 'review-row');
      const cells = [['Detail', item.label], ['Current ALE value', item.currentText], ['Incoming', item.incomingText]];
      for (const [name, value] of cells) { const cell = make('span', value); cell.dataset.label = name; row.append(cell); }
      return row;
    }));
  }
}
function queueAleRender(event) {
  if (event && byId('aleLink').contains(event.target)) return;
  if (ui.aleQueued) return;
  ui.aleQueued = true;
  setTimeout(() => { ui.aleQueued = false; renderAle(); }, 150);
}
document.addEventListener('input', queueAleRender);
document.addEventListener('change', queueAleRender);
byId('aleSource').onchange = () => {
  state.aleLink = byId('aleSource').value;
  ui.copySelection.clear();
  ui.pendingPlan = null;
  byId('aleStatus').textContent = state.aleLink ? 'Linked to ' + agreementName(state.aleLink) + '. Nothing is copied until you choose details below.' :
    'ALE is unlinked. Its draft is kept as is.';
  renderAle();
};
function applyAleCopy(plan) {
  M.applyCopy(draft('ale'), plan);
  ui.copySelection.clear();
  ui.pendingPlan = null;
  byId('aleStatus').textContent = 'Copied to ALE: ' + plan.map(item => item.label.toLowerCase()).join(', ') + '. Each draft keeps its own edits from here.';
  renderAle();
  if (state.agreement === 'ale') rerenderCurrent();
}
byId('copyToAle').onclick = () => {
  const source = state.drafts[state.aleLink];
  if (!source) return;
  const plan = M.planCopy(source, draft('ale'), [...ui.copySelection]);
  if (!plan.length) return;
  if (plan.some(item => item.conflict)) {
    ui.pendingPlan = plan;
    byId('aleStatus').textContent = 'Some ALE details already have values. Review them before replacing.';
    renderAle();
    byId('confirmCopy').focus();
    return;
  }
  applyAleCopy(plan);
};
byId('confirmCopy').onclick = () => {
  const source = state.drafts[state.aleLink];
  if (!source || !ui.pendingPlan) return;
  applyAleCopy(M.planCopy(source, draft('ale'), ui.pendingPlan.map(item => item.id)));
};
byId('cancelCopy').onclick = () => {
  ui.pendingPlan = null;
  byId('aleStatus').textContent = 'Kept the current ALE values. Nothing was copied.';
  renderAle();
};

// ---------- agreement switching & misc ----------
function rerenderCurrent() {
  const view = currentView();
  if (view === 'intake') renderForm();
  if (view === 'damage') renderDamage();
  if (view === 'review') { byId('signStatus').textContent = ''; renderPacket(); }
}
const customComponent = byId('customComponent');
customComponent.oninput = refreshSelection;
customComponent.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) byId('addSelected').click();
};
byId('addSelected').onclick = () => {
  const custom = M.singleLine(customComponent.value);
  const components = [...selectedComponents];
  if (custom) components.push(custom);
  if (!addDamage(components)) return;
  customComponent.value = '';
  refreshSelection();
};
byId('addAreaOnly').onclick = () => addDamage(['']);
byId('location').onchange = () => {
  clearSelection();
  byId('customLabel').hidden = byId('location').value !== 'custom';
  byId('addAreaOnly').hidden = byId('customLabel').hidden;
  if (!byId('customLabel').hidden) byId('customLocation').focus();
};
document.querySelectorAll('[data-view]').forEach(button => button.onclick = () => setView(button.dataset.view));
const agreementButtons = document.querySelectorAll('[data-agreement]');
for (const button of agreementButtons) {
  button.onclick = () => {
    if (state.agreement === button.dataset.agreement) return;
    if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
    state.agreement = button.dataset.agreement;
    draft();
    for (const choice of agreementButtons) choice.setAttribute('aria-pressed', choice === button);
    byId('agreementLabel').textContent = button.textContent;
    rerenderCurrent();
    renderAle();
  };
}
document.querySelectorAll('[data-area]').forEach(button => button.onclick = () => {
  if (state.area === button.dataset.area) return;
  state.area = button.dataset.area; renderDamage();
});
byId('sample').onclick = () => {
  const d = draft();
  if ((d.lines.length || d.roughEstimate !== '' || state.client.fields['Insured Name 1'] || d.internalNotes || d.publicNotes) && !window.confirm('Replace the client profile and this ' + agreementName() + ' draft with sample data?')) return;
  state.client.sameAddress = false;
  Object.assign(state.client.fields, {'Insured Name 1': 'Jordan Example', 'Insured Name_2': 'Taylor Example', 'Mailing Address': '12 Sample Lane, Parkland, FL', 'Claim Address': '24 Demo Lane, Parkland, FL', 'Email 1': 'jordan@example.com', 'Email 2': 'taylor@example.com', 'Signed By': 'Joseph Whitefall', 'License No': 'E166230'});
  d.fields = {Claim: 'TEST-1048', Policy: 'DEMO-3021', 'Insurance Company': 'Example Insurance', 'Date of Loss': '2026-11-10', 'TYPE of Loss': 'Water intrusion'};
  d.lossOverride = false;
  d.lossAddress = '';
  d.roughEstimate = '$12,500';
  d.description = '';
  d.descriptionEdited = false;
  d.publicNotes = '';
  d.lines = [
    {area: 'Interior', location: 'Bedroom 2', component: 'Ceiling drywall', observed: 'Water staining and soft drywall.'},
    {area: 'Exterior', location: 'Rear of home', component: 'Fascia', observed: 'Fascia visibly detached at rear elevation.'}
  ];
  setView('damage');
};
draft();
renderForm();
renderAle();
loadSigningConfig();
