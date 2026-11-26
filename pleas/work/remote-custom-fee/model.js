'use strict';
// Pure builder logic shared by the agreement UI (app.js) and the regression tests:
// drafts, ALE copying, money/phone formatting, packet values and text layout.
// Loaded as a classic script; exposes window.PajoeFieldAgreements.
(function (root) {
  const AGREEMENT_KEYS = ['supplemental', 'isaias', 'ale', 'flood', 'custom'];
  // Template versions the builder lays out today. Each export and signing snapshot names its
  // version so the server never combines one version's field geometry with another's pages.
  const TEMPLATES = {
    'standard-2026-11-24': {agreement: 'supplemental', directory: 'pages/v2026-11-24/standard', pages: 9},
    'isaias-v22': {agreement: 'isaias', directory: 'pages/isaias', pages: 9},
    'ale-2026-11-24': {agreement: 'ale', directory: 'pages/v2026-11-24/ale', pages: 9},
    'flood-2026-11-24': {agreement: 'flood', directory: 'pages/v2026-11-24/flood', pages: 10},
    // r2: intake captions match the reflowed page 2/3 layout; ALE prints its page 6 Loss Address.
    'standard-2026-11-24-r2': {agreement: 'supplemental', directory: 'pages/v2026-11-24-r2/standard', pages: 9},
    'ale-2026-11-24-r2': {agreement: 'ale', directory: 'pages/v2026-11-24-r2/ale', pages: 9},
    'flood-2026-11-24-r2': {agreement: 'flood', directory: 'pages/v2026-11-24-r2/flood', pages: 10},
    // r3: the supplied packets already lay out every box, so their source widget rectangles are used
    // as-is (sourceGeometry: no page 2/3 reflow, no added last-four box) and each "check one" choice
    // is selected per claim.
    'flood-2026-11-24-r3': {agreement: 'flood', directory: 'pages/v2026-11-24-r3/flood', pages: 11, sourceGeometry: true, choices: ['claimType']},
    'ale-2026-11-24-r3': {agreement: 'ale', directory: 'pages/v2026-11-24-r3/ale', pages: 10, sourceGeometry: true, choices: ['claimType', 'aleProperty']},
    // r4: complete ten-page Standard and Hurricane sources; only two printed claim-type boxes.
    'standard-2026-11-24-r4': {agreement: 'supplemental', directory: 'pages/v2026-11-24-r4/standard', pages: 10, sourceGeometry: true, choices: ['claimTypeTwo']},
    'isaias-2026-11-24-r4': {agreement: 'isaias', directory: 'pages/v2026-11-24-r4/isaias', pages: 10, sourceGeometry: true, choices: ['claimTypeTwo']},
    // Custom fee: Standard r4 with its page 8 Fee Percent text removed; prints the claim's own rate in
    // that box at the source's printed-fee size, left-aligned like the original "20".
    'standard-custom-2026-11-24': {agreement: 'custom', directory: 'pages/vstandard-custom-2026-11-24', pages: 10, sourceGeometry: true, choices: ['claimTypeTwo'],
      fee: {key: 'Fee Percent', page: 7, rect: [242.4, 593, 300, 617], size: 17.4, max: 20}}
  };
  // Only these older versions print a fixed representative on the Flood letter (page 10).
  const FIXED_REPRESENTATIVE_TEMPLATES = ['flood-2026-11-24', 'flood-2026-11-24-r2'];
  // Per-claim "check one" choices of the r3 sources. Blank until chosen; never derived or copied.
  const CHOICES = {
    claimType: {key: 'Claim Type', label: 'Claim type (check one)', options: [
      {value: 'Emergency', label: 'Emergency claim', field: 'Claim Type Emergency'},
      {value: 'NonEmergency', label: 'Non-emergency claim', field: 'Claim Type NonEmergency'},
      {value: 'Supplemental', label: 'Supplemental / reopened claim', field: 'Claim Type Supplemental'}]},
    // r4 Standard/Hurricane print exactly two boxes; there is no separate Supplemental box to check.
    claimTypeTwo: {key: 'Claim Type', label: 'Claim type (check one)', options: [
      {value: 'Emergency', label: 'Emergency claim', field: 'Claim Type Emergency'},
      {value: 'NonEmergency', label: 'Non-emergency / Supplemental claim', field: 'Claim Type NonEmergency'}]},
    aleProperty: {key: 'ALE Property', label: 'ALE policy issued on my (check one)', options: [
      {value: 'Home', label: 'Home', field: 'ALE Home'},
      {value: 'Mobile Home', label: 'Mobile home', field: 'ALE Mobile Home'},
      {value: 'Condominium', label: 'Condominium unit', field: 'ALE Condo'}]}
  };
  const AGREEMENTS = {
    supplemental: {name: 'Standard 20%', template: 'standard-2026-11-24-r4'},
    isaias: {name: 'Hurricane Isaias Emergency 10%', template: 'isaias-2026-11-24-r4'},
    ale: {name: 'ALE (Additional Living Expense)', template: 'ale-2026-11-24-r3'},
    flood: {name: 'Flood 20%', template: 'flood-2026-11-24-r3'},
    custom: {name: 'Custom fee', template: 'standard-custom-2026-11-24'}
  };
  // Editable claim defaults printed in the supplied sources. Flood's loss date starts blank; the r4
  // Hurricane source itself supplies its Date of Loss and type of loss (never inferred from the event).
  const CLAIM_DEFAULTS = {
    flood: {'Insurance Company': 'National Flood Insurance Program', 'TYPE of Loss': 'Flood'},
    isaias: {'Date of Loss': '2026-10-09', 'TYPE of Loss': 'Hurricane Isaias Damage'},
    // A genuinely new Custom fee claim starts at the Standard 20%; the rate is edited per claim.
    custom: {'Fee Percent': '20'}
  };
  // The older Flood page 10 letters of representation name this adjuster in fixed legal text.
  const FLOOD_REPRESENTATIVE = {name: 'Joseph Whitefall', license: 'E166230'};
  const INTERNAL_KEY = 'anymore info about the claim'; // template comments box on page 3
  const catalog = {
    Interior: ['Ceiling drywall','Wall drywall','Light fixture','Insulation','Flooring','Baseboard','Cabinets','Trim','Interior door','Ceiling paint','Wall paint'],
    Exterior: ['Roof','Soffit','Fascia','Gutters','Siding','Garage door','Front door','Sliding glass door','Window','Mailbox','Fencing','Downspout','Pool cage','Shed']
  };
  const locations = {
    Interior: [
      'Master bedroom', ...Array.from({length: 7}, (_, index) => `Bedroom ${index + 1}`),
      'Master bathroom', ...Array.from({length: 5}, (_, index) => `Bathroom ${index + 1}`),
      'Office','Den','Family room','Kitchen','Living room','Laundry','Hallway'
    ],
    Exterior: ['Main structure','Front of home','Rear of home','Left side','Right side','Porch','Patio','Detached structure','Yard']
  };
  const insuredContacts = [
    {name: 'Insured Name 1', email: 'Email 1', phone: 'Cell', label: 'First insured'},
    {name: 'Insured Name_2', email: 'Email 2', phone: 'WorkOther', label: 'Second insured'}
  ];
  // Shared client profile: entered once and used by every agreement draft.
  const CLIENT_KEYS = ['Insured Name 1','Insured Name_2','Email 1','Email 2','Cell','WorkOther','Mailing Address','Claim Address',
    'Mortgage Co','Loan','Status Current','Delinquent','of Months','last4','Referred By','Signed By','License No','Apprentice','Apprentice Lic #','Name_3','Phone',
    'DOB','POB','DOB - 2','POB 2','Adjuster Email','Apprentice Email'];
  const SIGNER_ROLES = [
    {role: 'insured1', label: 'First insured', name: 'Insured Name 1', email: 'Email 1'},
    {role: 'insured2', label: 'Second insured', name: 'Insured Name_2', email: 'Email 2'},
    {role: 'adjuster', label: 'Public adjuster', name: 'Signed By', email: 'Adjuster Email'},
    {role: 'apprentice', label: 'Apprentice', name: 'Apprentice', email: 'Apprentice Email'}
  ];
  const COVERAGE_KEYS = ['Cov A','Cov B','Cov C','Cov D'];
  const MONEY_KEYS = [...COVERAGE_KEYS];
  const DEDUCTIBLE_KEY = 'Deductible';
  const PHONE_KEYS = ['Cell','WorkOther','Plumbers Contact Phone','Contact Phone','Phone'];
  const DATE_KEYS = ['Date of Loss','Effective Dates','to','DOB','DOB - 2'];
  const BINARY_KEYS = [
    'Has the insured filed a claim before','Roof Tarped','Did the insured call a plumber','Do they have an invoice',
    'Does the insured still have the broken or damaged items','Did the insured call the mitigation company','Do they have paperwork',
    'Are there slow drain issues or lines when using the washing machine',
    'Is there any water come up now or in in the pass in any area of the house','Mold','Status Current','Delinquent'
  ];
  const FIELD_LABELS = {
    'What Happened': 'Damage description', 'Rough Estimate': 'Rough estimate',
    [INTERNAL_KEY]: 'Additional description / notes', 'Insurance Company': 'Insurance carrier',
    'TYPE of Loss': 'Type of loss', 'Mailing Address': 'Mailing address', 'Claim Address': 'Loss address'
  };
  const RECTS = {
    roughEstimatePage3: [53.72, 151, 562, 346],
    notesPage3: [53.72, 388, 562, 620]
  };
  // Font sizes in PDF points (612pt page width): 1.75cqw … 1.30cqw of the original layout.
  const SIZES = [10.71, 10.1, 9.49, 8.87, 8.26, 7.96];
  const PT_PER_CQW = 6.12;

  function blankDraft(agreement, id) {
    return {id, agreement, fields: {...(CLAIM_DEFAULTS[agreement] || {})}, lossOverride: false, lossAddress: '', lines: [], description: '', descriptionEdited: false,
      repairScope: '', repairEdited: false, roughEstimate: '', publicNotes: '', internalNotes: ''};
  }
  function createState() {
    return {
      agreement: 'supplemental', area: 'Exterior',
      client: {fields: {'Signed By': 'Joseph Whitefall', 'License No': 'E166230'}, sameAddress: false},
      drafts: {supplemental: null, isaias: null, ale: null, flood: null, custom: null},
      aleLink: '',
      sends: {supplemental: [], isaias: [], ale: [], flood: [], custom: []}
    };
  }
  function ensureDraft(state, agreement, newId) {
    if (!AGREEMENT_KEYS.includes(agreement)) throw new Error('Unknown agreement');
    if (!state.drafts[agreement]) state.drafts[agreement] = blankDraft(agreement, newId());
    return state.drafts[agreement];
  }
  function isClientKey(key) { return CLIENT_KEYS.includes(key); }
  function lossAddress(state, draft) {
    return draft && draft.lossOverride ? draft.lossAddress || '' : state.client.fields['Claim Address'] || '';
  }

  // ---------- money ----------
  function groupDigits(whole) {
    return whole.replace(/^0+(?=\d)/, '').replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  }
  function parseMoney(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t) return {ok: true, empty: true, value: ''};
    const m = /^\$?\s*((?:\d{1,3}(?:,\d{3})+)|\d+)?(?:\.(\d{1,2}))?$/.exec(t);
    if (!m || (m[1] === undefined && m[2] === undefined)) {
      return {ok: false, error: 'Enter a dollar amount such as 125000 or $125,000.50.'};
    }
    const whole = (m[1] || '0').replace(/,/g, '');
    if (whole.replace(/^0+/, '').length > 12) return {ok: false, error: 'That amount is too large.'};
    const cents = m[2] === undefined ? '' : '.' + m[2].padEnd(2, '0');
    return {ok: true, empty: false, value: '$' + groupDigits(whole) + cents};
  }
  function parseDeductible(text) {
    const t = String(text == null ? '' : text).trim();
    if (!t.includes('%')) return parseMoney(t);
    const m = /^(\d{1,3})(?:\.(\d{1,2}))?\s*%$/.exec(t);
    if (!m) return {ok: false, error: 'Enter a percentage such as 2% or a dollar amount such as $2,500.'};
    const whole = m[1].replace(/^0+(?=\d)/, '');
    const number = Number(whole + (m[2] ? '.' + m[2] : ''));
    if (number > 100) return {ok: false, error: 'A percentage deductible cannot be more than 100%.'};
    return {ok: true, empty: false, value: whole + (m[2] ? '.' + m[2] : '') + '%'};
  }
  function formatMoneyField(key, text) {
    return key === DEDUCTIBLE_KEY ? parseDeductible(text) : parseMoney(text);
  }
  function moneyErrors(state, agreement) {
    const draft = state.drafts[agreement];
    if (!draft) return [];
    const errors = [];
    for (const key of [...MONEY_KEYS, DEDUCTIBLE_KEY]) {
      const result = formatMoneyField(key, draft.fields[key]);
      if (!result.ok) errors.push({key, view: 'intake', error: result.error});
    }
    const estimate = parseMoney(draft.roughEstimate);
    if (!estimate.ok) errors.push({key: 'roughEstimate', view: 'damage', error: estimate.error});
    return errors;
  }

  // ---------- editable fee (Custom fee agreement) ----------
  function feeSpec(agreement) {
    const t = TEMPLATES[(AGREEMENTS[agreement] || {}).template];
    return t && t.fee ? t.fee : null;
  }
  // Positive percentage up to the printed maximum, at most two decimals. Never substitutes a default.
  function parseFee(text, max) {
    const raw = String(text == null ? '' : text).trim().replace(/\s*%$/, '');
    if (!raw) return {ok: false, error: 'Enter the fee percentage for this claim.'};
    if (!/^\d{1,3}(?:\.\d{1,2})?$/.test(raw)) return {ok: false, error: 'Enter the fee percentage as a number with at most 2 decimal places, for example 15 or 12.5.'};
    const value = Number(raw);
    if (!(value > 0) || value > max) return {ok: false, error: 'The fee percentage must be more than 0% and no more than ' + max + '%.'};
    return {ok: true, value: String(value)};
  }
  function feeErrors(state, agreement) {
    const fee = feeSpec(agreement);
    if (!fee) return [];
    const draft = state.drafts[agreement];
    const result = parseFee(draft ? draft.fields[fee.key] : '', fee.max);
    return result.ok ? [] : [{key: fee.key, view: 'fee', error: result.error}];
  }

  // ---------- phone ----------
  function formatPhone(text) {
    const raw = String(text == null ? '' : text).trim().replace(/\s+/g, ' ');
    if (!raw) return '';
    let main = raw;
    let ext = '';
    const extension = /^(.*?\d.*?)[\s,;]*(?:ext\.?|extension|x|#)\s*(\d{1,6})$/i.exec(raw);
    if (extension) { main = extension[1].trim(); ext = extension[2]; }
    const suffix = ext ? ' ext. ' + ext : '';
    const digits = main.replace(/\D/g, '');
    const plain = /^[\d\s().-]+$/.test(main);
    const us = d => '(' + d.slice(0, 3) + ') ' + d.slice(3, 6) + '-' + d.slice(6, 10);
    if (main.startsWith('+')) {
      if (/^\+[\d\s().-]+$/.test(main) && digits.length === 11 && digits[0] === '1') return '+1 ' + us(digits.slice(1)) + suffix;
      return main + suffix; // international: keep the caller's grouping
    }
    if (plain && digits.length === 10) return us(digits) + suffix;
    if (plain && digits.length === 11 && digits[0] === '1') return '+1 ' + us(digits.slice(1)) + suffix;
    return main + suffix;
  }

  // ---------- damage narrative ----------
  function singleLine(text) { return String(text || '').trim().replace(/\s+/g, ' '); }
  function sentence(text) { return /[.!?]$/.test(text) ? text : text + '.'; }
  function damageNarrative(lines, includeObservations) {
    const narrative = [];
    for (const area of ['Exterior', 'Interior']) {
      const areaLines = lines.filter(line => line.area === area);
      if (!areaLines.length) continue;
      if (area === 'Exterior') {
        areaLines.sort((a, b) => Number(/^roof$/i.test(b.component)) - Number(/^roof$/i.test(a.component)));
      }
      const groups = new Map();
      for (const {component, location, observed} of areaLines) {
        const name = singleLine(location);
        const key = name.toLowerCase();
        if (!groups.has(key)) groups.set(key, {name, items: []});
        const group = groups.get(key);
        const note = includeObservations && singleLine(observed || '').replace(/\.$/, '');
        if (component) {
          const item = catalog[area].includes(component) ? component.toLowerCase() : singleLine(component);
          group.items.push(item + (note ? ` (${note})` : ''));
        } else if (note) {
          group.items.push(note);
        }
      }
      const places = [...groups.values()].map(({name, items}) => sentence([name, ...items].join(', ')));
      narrative.push(`${area} damage includes the following areas. ${places.join(' ')}`);
    }
    return narrative.join(' ');
  }
  // Damage description: generated from the scope until manually edited; a manual edit is
  // kept through later scope changes until it is explicitly regenerated.
  function damageDescription(draft) {
    if (!draft) return '';
    return draft.descriptionEdited ? String(draft.description || '') : damageNarrative(draft.lines, true);
  }
  function editDescription(draft, text) {
    draft.description = String(text == null ? '' : text);
    draft.descriptionEdited = true;
  }
  function regenerateDescription(draft) {
    draft.description = '';
    draft.descriptionEdited = false;
    return damageNarrative(draft.lines, true);
  }
  // ---------- repair scope ----------
  // Every scope line starts as a replacement; paintable items offer prep / primer / two coats.
  const REPAIR_ACTIONS = ['Replace', 'Repair', 'Remove and reset', 'Clean and treat'];
  const PAINT_OPTIONS = [{id: 'prep', label: 'Prep'}, {id: 'primer', label: 'Primer'}, {id: 'twoCoats', label: 'Two coats of paint'}];
  const PAINTABLE = ['Ceiling drywall','Wall drywall','Baseboard','Cabinets','Trim','Interior door','Ceiling paint','Wall paint',
    'Soffit','Fascia','Siding','Garage door','Front door'];
  function isPaintable(line) {
    return Boolean(line.component) && (PAINTABLE.includes(line.component) || !catalog[line.area]?.includes(line.component));
  }
  function lineAction(line) { return REPAIR_ACTIONS.includes(line.action) ? line.action : 'Replace'; }
  function paintSteps(line) {
    if (!isPaintable(line)) return '';
    const p = line.paint || {};
    const steps = [p.prep && 'prep', p.primer && 'prime', p.twoCoats && 'apply two coats of paint'].filter(Boolean);
    if (!steps.length) return '';
    return steps.length === 1 ? steps[0] : steps.slice(0, -1).join(', ') + ' and ' + steps[steps.length - 1];
  }
  function repairNarrative(lines) {
    const out = [];
    for (const area of ['Exterior', 'Interior']) {
      const groups = new Map();
      for (const line of lines.filter(l => l.area === area && l.component)) {
        const name = singleLine(line.location);
        if (!groups.has(name.toLowerCase())) groups.set(name.toLowerCase(), {name, items: []});
        const item = catalog[area].includes(line.component) ? line.component.toLowerCase() : singleLine(line.component);
        const steps = paintSteps(line);
        groups.get(name.toLowerCase()).items.push(lineAction(line).toLowerCase() + ' ' + item + (steps ? '; ' + steps : ''));
      }
      if (!groups.size) continue;
      out.push(area + ' repair scope: ' + [...groups.values()].map(g => sentence(g.name + ': ' + g.items.join(', '))).join(' '));
    }
    return out.join(' ');
  }
  // Repair scope: generated from the scope lines until manually edited; an edit is kept through
  // later scope changes and navigation until it is explicitly regenerated.
  function repairScope(draft) {
    if (!draft) return '';
    return draft.repairEdited ? String(draft.repairScope || '') : repairNarrative(draft.lines);
  }
  function editRepairScope(draft, text) {
    draft.repairScope = String(text == null ? '' : text);
    draft.repairEdited = true;
  }
  function regenerateRepairScope(draft) {
    draft.repairScope = '';
    draft.repairEdited = false;
    return repairNarrative(draft.lines);
  }
  function roughEstimateText(draft) {
    const estimate = parseMoney(draft.roughEstimate);
    return [singleLine(repairScope(draft)), estimate.ok && !estimate.empty && `The total rough estimate is ${estimate.value}.`].filter(Boolean).join(' ');
  }
  function agreementDate(value) {
    return value ? String(value).replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$2/$3/$1') : value;
  }

  // ---------- packet values ----------
  function packetValues(state, agreement) {
    const draft = state.drafts[agreement] || blankDraft(agreement, '');
    const values = {};
    for (const key of CLIENT_KEYS) if (state.client.fields[key]) values[key] = state.client.fields[key];
    for (const [key, value] of Object.entries(draft.fields)) if (!isClientKey(key) && value) values[key] = value;
    values['Claim Address'] = lossAddress(state, draft);
    values['Adjuster Lic #'] = state.client.fields['License No'] || '';
    for (const key of DATE_KEYS) values[key] = agreementDate(values[key]);
    delete values.Date;
    delete values.Date_2;
    values.__check = 'X'; // checkboxes selected in the source contract
    for (const key of Object.keys(values)) if (/^(Claim Type|ALE) /.test(key)) delete values[key];
    for (const choice of Object.values(CHOICES)) {
      const option = choice.options.find(o => o.value === draft.fields[choice.key]);
      if (option) values[option.field] = 'X';
    }
    for (const key of [...MONEY_KEYS, DEDUCTIBLE_KEY]) {
      const result = formatMoneyField(key, values[key]);
      if (result.ok) values[key] = result.value;
    }
    for (const key of PHONE_KEYS) if (values[key]) values[key] = formatPhone(values[key]);
    values['What Happened'] = damageDescription(draft);
    values['Rough Estimate'] = roughEstimateText(draft);
    values['Number of rooms damaged'] = draft.lines.length ?
      String(new Set(draft.lines.filter(line => line.area === 'Interior').map(line => line.location)).size) : '';
    // The page 3 comments box carries ONLY the printable agreement notes; internal
    // follow-up notes live in draft.internalNotes and are never mapped.
    values[INTERNAL_KEY] = String(draft.publicNotes || '').replace(/\r\n?/g, '\n').replace(/\s+$/, '');
    const fee = feeSpec(agreement);
    if (fee) { const result = parseFee(draft.fields[fee.key], fee.max); values[fee.key] = result.ok ? result.value : ''; }
    else delete values['Fee Percent'];
    return values;
  }

  // Flood page 10 names its representative in fixed legal text, so the selected adjuster must match it.
  function packetIssues(state, agreement) {
    const fee = feeErrors(state, agreement);
    if (fee.length) return fee.map(e => e.error);
    if (!FIXED_REPRESENTATIVE_TEMPLATES.includes(AGREEMENTS[agreement].template)) return [];
    const name = singleLine(state.client.fields['Signed By']).toLowerCase();
    const license = singleLine(state.client.fields['License No']).toUpperCase();
    if (name === FLOOD_REPRESENTATIVE.name.toLowerCase() && license === FLOOD_REPRESENTATIVE.license) return [];
    return ['The Flood packet\'s page 10 letter of representation names ' + FLOOD_REPRESENTATIVE.name + ', License # ' +
      FLOOD_REPRESENTATIVE.license + '. Set the public adjuster to ' + FLOOD_REPRESENTATIVE.name + ' / ' + FLOOD_REPRESENTATIVE.license +
      ' in New Client Info, or use another agreement.'];
  }

  // Missing "check one" choices block sending for signature (Download/Print stay available).
  function choicesFor(agreement) {
    return ((TEMPLATES[AGREEMENTS[agreement].template] || {}).choices || []).map(id => ({id, ...CHOICES[id]}));
  }
  function choiceErrors(state, agreement) {
    const draft = state.drafts[agreement];
    return choicesFor(agreement).filter(c => !c.options.some(o => o.value === (draft && draft.fields[c.key])))
      .map(c => ({key: c.key, error: 'Choose the ' + c.label.replace(/ \(check one\)$/, '').toLowerCase() + ' in New Client Info before sending for signature.'}));
  }

  // ---------- signers ----------
  const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,63}$/;
  // Every named person signs: first insured, second insured when named, public adjuster, and
  // apprentice when named. Read from the live client profile only when a new version is frozen.
  function namedSigners(state) {
    const f = state.client.fields;
    return SIGNER_ROLES.map(r => ({role: r.role, label: r.label, name: singleLine(f[r.name]), email: String(f[r.email] || '').trim(), nameKey: r.name, emailKey: r.email}))
      .filter(s => s.name || s.role === 'insured1' || s.role === 'adjuster');
  }
  function signerErrors(list) {
    const errors = [];
    const seen = new Map();
    for (const s of list) {
      if (!s.name) { errors.push({role: s.role, key: s.nameKey, error: 'Enter the ' + s.label.toLowerCase() + ' name in New Client Info.'}); continue; }
      if (!EMAIL_RE.test(s.email)) { errors.push({role: s.role, key: s.emailKey, error: 'Enter a valid signing email for ' + s.name + ' (' + s.label.toLowerCase() + ').'}); continue; }
      const lower = s.email.toLowerCase();
      if (seen.has(lower)) errors.push({role: s.role, key: s.emailKey, error: s.name + ' and ' + seen.get(lower) + ' cannot share a signing email.'});
      else seen.set(lower, s.name);
    }
    return errors;
  }
  function roleLabel(role, index) {
    const found = SIGNER_ROLES.find(r => r.role === role);
    return found ? found.label : (index === 0 ? 'First insured' : 'Second insured');
  }

  // ---------- layout (shared by preview, print and the signing PDF) ----------
  function fallbackMeasure(text, size) { return text.length * size * 0.56; }
  function wrapParagraph(paragraph, width, size, measure, out) {
    const words = paragraph.split(' ').filter((word, index, all) => word || (index > 0 && index < all.length - 1));
    if (!words.length) { out.push(''); return; }
    let line = '';
    const pushLong = word => {
      let chunk = '';
      for (const ch of word) {
        if (chunk && measure(chunk + ch, size) > width) { out.push(chunk); chunk = ch; } else chunk += ch;
      }
      return chunk;
    };
    for (const word of words) {
      const candidate = line ? line + ' ' + word : word;
      if (measure(candidate, size) <= width) { line = candidate; continue; }
      if (line) out.push(line);
      line = measure(word, size) <= width ? word : pushLong(word);
    }
    out.push(line);
  }
  function layoutText(text, rect, mode, measure) {
    measure = measure || fallbackMeasure;
    const width = (rect[2] - rect[0]) * 0.985;
    const height = rect[3] - rect[1];
    const lh = mode === 'field' ? 1.1 : 1.25;
    const source = mode === 'narrative' ? [singleLine(text)] :
      String(text).replace(/\r\n?/g, '\n').replace(/\t/g, ' ').split('\n').map(p => p.replace(/ {2,}/g, ' ').replace(/\s+$/, ''));
    let result;
    for (const size of SIZES) {
      const lines = [];
      for (const paragraph of source) wrapParagraph(paragraph, width, size, measure, lines);
      while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
      result = {lines, size, lh, fits: lines.length * size * lh <= height + 0.5};
      if (result.fits) break;
    }
    return result;
  }
  function pageEntries(fields, index, template) {
    let entries = fields.map(entry => [...entry]);
    if (template && TEMPLATES[template] && TEMPLATES[template].sourceGeometry) return entries;
    if (index === 1) {
      entries = entries.filter(([key]) => key !== 'Rough Estimate').map(entry =>
        entry[0] === 'What Happened' ? [entry[0], entry[1], entry[2], 562, 736] : entry);
    }
    if (index === 2) {
      entries = entries.map(entry => entry[0] === INTERNAL_KEY ? [INTERNAL_KEY, ...RECTS.notesPage3] : entry);
      entries.push(['Rough Estimate', ...RECTS.roughEstimatePage3]);
    }
    if (index === 0) entries.push(['last4', 404, 495, 470, 514]);
    return entries;
  }
  function modeFor(key) {
    if (key === INTERNAL_KEY) return 'notes';
    return key === 'What Happened' || key === 'Rough Estimate' ? 'narrative' : 'field';
  }
  // Rectangle the fit hints check for a key: the smallest box that prints it in this template.
  function templateRect(pages, template, key) {
    let best = null;
    pages.forEach((fields, index) => {
      for (const [k, x1, y1, x2, y2] of pageEntries(fields, index, template)) {
        if (k === key && (!best || (x2 - x1) * (y2 - y1) < (best[2] - best[0]) * (best[3] - best[1]))) best = [x1, y1, x2, y2];
      }
    });
    return best;
  }
  function buildOverlays(values, pages, measure, template) {
    const overlays = [];
    const source = Boolean(template && TEMPLATES[template] && TEMPLATES[template].sourceGeometry);
    pages.forEach((fields, index) => {
      for (const [key, x1, y1, x2, y2] of pageEntries(fields, index, template)) {
        let value = values[key];
        if (!source && index === 5 && key === 'Claim Address' && y1 < 200) value = values['Mailing Address'] || value;
        if (!value) continue;
        const fee = template && TEMPLATES[template] && TEMPLATES[template].fee;
        if (fee && key === fee.key && index === fee.page) {
          overlays.push({page: index, key, label: 'Fee percentage', rect: [...fee.rect], mode: 'field', align: 'center', lines: [value], size: fee.size, lh: 1.1, fits: true});
          continue;
        }
        const mode = modeFor(key);
        const rect = [x1, y1, x2, y2];
        const layout = layoutText(value, rect, mode, measure);
        overlays.push({page: index, key, label: FIELD_LABELS[key] || key, rect, mode,
          align: mode === 'field' ? 'center' : 'top', lines: layout.lines, size: layout.size, lh: layout.lh, fits: layout.fits});
      }
    });
    return overlays;
  }

  // ---------- ALE copy ----------
  const COPY_CHOICES = [
    {id: 'lossDate', label: 'Loss date', keys: ['Date of Loss']},
    {id: 'cause', label: 'Cause of loss', keys: ['TYPE of Loss']},
    {id: 'carrier', label: 'Carrier', keys: ['Insurance Company']},
    {id: 'policy', label: 'Policy number', keys: ['Policy']},
    {id: 'claim', label: 'Claim number', keys: ['Claim']},
    {id: 'lossAddress', label: 'Loss address for this claim', loss: true},
    {id: 'coverage', label: 'Coverages & deductible', keys: [...COVERAGE_KEYS, DEDUCTIBLE_KEY]},
    {id: 'damage', label: 'Damage scope, description & repair scope', lines: true},
    {id: 'notes', label: 'Agreement notes', notes: true}
  ];
  function cloneLines(lines) {
    return lines.map(line => {
      const copy = {area: line.area, location: line.location, component: line.component, observed: line.observed || ''};
      if (line.action) copy.action = lineAction(line);
      if (line.paint) copy.paint = {prep: Boolean(line.paint.prep), primer: Boolean(line.paint.primer), twoCoats: Boolean(line.paint.twoCoats)};
      return copy;
    });
  }
  function emptyChoice(choice) {
    if (choice.lines) return {lines: [], edited: false, description: '', repairEdited: false, repair: ''};
    return choice.notes || choice.loss ? '' : {};
  }
  function choiceValue(draft, choice) {
    if (!draft) return emptyChoice(choice);
    if (choice.lines) {
      const edited = Boolean(draft.descriptionEdited);
      const repairEdited = Boolean(draft.repairEdited);
      return {lines: cloneLines(draft.lines), edited, description: edited ? String(draft.description || '') : '',
        repairEdited, repair: repairEdited ? String(draft.repairScope || '') : ''};
    }
    if (choice.notes) return draft.publicNotes || '';
    if (choice.loss) return draft.lossOverride ? String(draft.lossAddress || '').trim() : '';
    const out = {};
    for (const key of choice.keys) if (draft.fields[key]) out[key] = draft.fields[key];
    return out;
  }
  function choiceEmpty(value, choice) {
    if (choice.lines) return value.lines.length === 0 && !value.edited && !value.repairEdited;
    if (choice.notes || choice.loss) return !String(value).trim();
    return Object.keys(value).length === 0;
  }
  function summarizeChoice(value, choice) {
    if (choiceEmpty(value, choice)) return '';
    if (choice.lines) {
      const items = value.lines.length ? value.lines.length + (value.lines.length === 1 ? ' item: ' : ' items: ') +
        value.lines.map(line => [line.location, line.component].filter(Boolean).join(' · ')).join('; ') : 'No scope items';
      return [items, value.edited && 'Edited description: ' + (value.description.trim() || '(blank)'),
        value.repairEdited && 'Edited repair scope: ' + (value.repair.trim() || '(blank)')].filter(Boolean).join(' · ');
    }
    if (choice.notes || choice.loss) return String(value);
    if (choice.id === 'coverage') return Object.entries(value).map(([key, v]) => (key === DEDUCTIBLE_KEY ? 'Deductible' : 'Coverage ' + key.slice(4)) + ' ' + v).join(' · ');
    if (choice.id === 'lossDate') return agreementDate(value['Date of Loss']);
    return Object.values(value).join(' ');
  }
  function sameValue(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
  function planCopy(source, target, ids) {
    const plan = [];
    for (const choice of COPY_CHOICES) {
      if (!ids.includes(choice.id)) continue;
      const incoming = choiceValue(source, choice);
      if (choiceEmpty(incoming, choice)) continue;
      let current;
      if (choice.keys) {
        current = {};
        for (const key of Object.keys(incoming)) if (target.fields[key]) current[key] = target.fields[key];
      } else current = choiceValue(target, choice);
      const conflict = !choiceEmpty(current, choice) && !sameValue(current, choice.keys ? Object.fromEntries(Object.keys(current).map(k => [k, incoming[k]])) : incoming);
      plan.push({id: choice.id, label: choice.label, current, incoming, conflict,
        currentText: summarizeChoice(current, choice), incomingText: summarizeChoice(incoming, choice)});
    }
    return plan;
  }
  function applyCopy(target, plan) {
    for (const item of plan) {
      const choice = COPY_CHOICES.find(c => c.id === item.id);
      if (choice.lines) {
        target.lines = cloneLines(item.incoming.lines);
        target.descriptionEdited = Boolean(item.incoming.edited);
        target.description = target.descriptionEdited ? String(item.incoming.description) : '';
        target.repairEdited = Boolean(item.incoming.repairEdited);
        target.repairScope = target.repairEdited ? String(item.incoming.repair) : '';
      } else if (choice.notes) target.publicNotes = String(item.incoming);
      else if (choice.loss) { target.lossOverride = true; target.lossAddress = String(item.incoming); }
      else for (const [key, value] of Object.entries(item.incoming)) target.fields[key] = value;
    }
    return target;
  }

  // ---------- signing snapshot ----------
  function signingContent(agreement, draftId, template, signers, overlays) {
    return {
      agreement, draftId, template,
      signers: signers.map(s => ({role: s.role, name: s.name, email: s.email})),
      overlays: overlays.map(o => ({page: o.page, rect: o.rect.slice(), lines: o.lines.slice(), size: o.size, lh: o.lh, align: o.align}))
    };
  }
  const overlayJson = list => list.map(o => ({page: o.page, rect: o.rect, lines: o.lines, size: o.size, lh: o.lh, align: o.align}));
  function canonicalContent(content) {
    return JSON.stringify({agreement: content.agreement, draftId: content.draftId, template: content.template,
      signers: content.signers.map(s => ({role: s.role, name: s.name, email: s.email})), overlays: overlayJson(content.overlays)});
  }
  // Must match the server's canonicalSnapshot exactly (same key order).
  function canonicalSnapshot(s) {
    return JSON.stringify({agreement: s.agreement, draftId: s.draftId, version: s.version, mode: s.mode, template: s.template,
      signers: s.signers.map(x => ({role: x.role, name: x.name, email: x.email})), overlays: overlayJson(s.overlays)});
  }
  // One in-person signing action per signer frozen in the sent snapshot (never the live client
  // profile), all opening the same request/version. Rows sent before roles existed list insureds only.
  function signingActions(entry) {
    if (!entry || entry.mode !== 'onsite' || !entry.documentId || !['accepted', 'sent'].includes(entry.state) || entry.providerStatus === 'Completed') return [];
    const list = entry.snapshot.signers;
    return list.map((signer, index) => ({index, name: signer.name, role: signer.role || (index === 0 ? 'insured1' : 'insured2'),
      label: list.length === 1 ? 'Open signing session' : 'Open signing — ' + signer.name + ' (' + roleLabel(signer.role, index).toLowerCase() + ')'}));
  }
  const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
  function unsupportedCharacters(text) {
    const bad = new Set();
    for (const ch of String(text)) {
      const code = ch.codePointAt(0);
      if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(ch)) continue;
      bad.add(ch);
    }
    return [...bad];
  }
  function deepFreeze(value) {
    if (value && typeof value === 'object') {
      Object.freeze(value);
      for (const key of Object.keys(value)) deepFreeze(value[key]);
    }
    return value;
  }

  root.PajoeFieldAgreements = {
    CHOICES, FIXED_REPRESENTATIVE_TEMPLATES, choicesFor, choiceErrors, templateRect,
    AGREEMENT_KEYS, AGREEMENTS, TEMPLATES, CLAIM_DEFAULTS, FLOOD_REPRESENTATIVE, SIGNER_ROLES, REPAIR_ACTIONS, PAINT_OPTIONS, PAINTABLE,
    isPaintable, lineAction, paintSteps, repairNarrative, repairScope, editRepairScope, regenerateRepairScope, roughEstimateText,
    packetIssues, namedSigners, signerErrors, roleLabel, INTERNAL_KEY, catalog, locations, insuredContacts, CLIENT_KEYS, COVERAGE_KEYS,
    MONEY_KEYS, DEDUCTIBLE_KEY, PHONE_KEYS, DATE_KEYS, BINARY_KEYS, FIELD_LABELS, RECTS, SIZES, PT_PER_CQW, COPY_CHOICES,
    blankDraft, createState, ensureDraft, isClientKey, lossAddress, parseMoney, parseDeductible, formatMoneyField, moneyErrors, feeSpec, parseFee, feeErrors,
    formatPhone, singleLine, damageNarrative, damageDescription, editDescription, regenerateDescription, agreementDate, packetValues, layoutText, pageEntries, buildOverlays,
    choiceValue, choiceEmpty, summarizeChoice, planCopy, applyCopy, cloneLines,
    signingContent, canonicalContent, canonicalSnapshot, signingActions, unsupportedCharacters, deepFreeze
  };
})(typeof window !== 'undefined' ? window : globalThis);

