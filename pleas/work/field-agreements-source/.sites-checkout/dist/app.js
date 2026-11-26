'use strict';
const byId = id => document.getElementById(id);
const catalog = {
  Interior: ['Ceiling drywall','Wall drywall','Light fixture','Insulation','Flooring','Baseboard','Cabinets','Trim','Interior door','Ceiling paint','Wall paint'],
  Exterior: ['Roof','Soffit','Fascia','Gutters','Siding','Garage door','Front door','Sliding glass door','Window','Mailbox','Fencing','Downspout','Pool cage','Shed']
};
const locations = {
  Interior: [
    'Master bedroom', ...Array.from({length:7}, (_, index) => `Bedroom ${index + 1}`),
    'Master bathroom', ...Array.from({length:5}, (_, index) => `Bathroom ${index + 1}`),
    'Office','Den','Family room','Kitchen','Living room','Laundry','Hallway'
  ],
  Exterior:['Main structure','Front of home','Rear of home','Left side','Right side','Porch','Patio','Detached structure','Yard']
};
const insuredContacts = [
  {name:'Insured Name 1', email:'Email 1', phone:'Cell', label:'First insured'},
  {name:'Insured Name_2', email:'Email 2', phone:'WorkOther', label:'Second insured'}
];
const internalNotesKey = 'anymore info about the claim';
const sections = [
  ['Policyholders',[
    ...insuredContacts.flatMap(({name,email,phone,label}) => [
      [name,label+' name'],[email,label+' email'],[phone,label+' phone number']
    ]),
    ['Mailing Address','Mailing address'],['Claim Address','Loss address']
  ]],
  ['Insurance & loss',[['Insurance Company','Insurance carrier'],['Claim','Claim number'],['Policy','Policy number'],['Date of Loss','Date of loss'],['TYPE of Loss','Type of loss'],['Cov A','Coverage A'],['Cov B','Coverage B'],['Cov C','Coverage C'],['Cov D','Coverage D'],['Deductible','Deductible'],['Effective Dates','Policy start date'],['to','Policy end date']]],
  ['Mortgage & adjuster',[['Mortgage Co','Mortgage company'],['Loan','Loan number'],['Status Current','Current?'],['Delinquent','Delinquent?'],['of Months','Months delinquent'],['last4','Last four of SSN (sample only)'],['Referred By','Referral source'],['Signed By','Public adjuster name'],['License No','Public adjuster license'],['Apprentice','Apprentice name'],['Apprentice Lic #','Apprentice license']]],
  ['Property & inspection',[['home built','Year built'],['Has the insured filed a claim before','Prior claim?'],['Material of roof','Roof material'],['Year','Roof age'],['Roof Tarped','Roof tarped?'],['Home stories','Stories'],['buy the home','Year purchased'],['Did the insured call a plumber','Plumber contacted?'],['Do they have an invoice','Plumber invoice available?'],['Plumbing Co Info','Plumber / company'],['Plumbers Contact Phone','Plumber phone'],['Does the insured still have the broken or damaged items','Damaged items retained?'],['Did the insured call the mitigation company','Mitigation company contacted?'],['Do they have paperwork','Mitigation paperwork available?'],['Company Name','Mitigation company'],['Contact Phone','Mitigation phone'],['Are there slow drain issues or lines when using the washing machine','Slow drains?'],['Is there any water come up now or in in the pass in any area of the house','Water backup?'],['Are they in need of any of lines need to be snaked out How frequently','Lines snaked / frequency'],['Time','Approximate time of loss'],['Mold','Visible mold?']]],
  ['Additional notes & referral',[['Name_3','Referral name'],['Phone','Referral phone'],[internalNotesKey,'Additional claim notes (internal)']]]
];
const agreements = {
  supplemental: {directory:'pages', fields:pdfFields},
  isaias: {directory:'pages/isaias', fields:additionalAgreementFields.isaias},
  ale: {directory:'pages/ale', fields:additionalAgreementFields.ale}
};
const state = {agreement:'supplemental', area:'Exterior', sameAddress:false, roughEstimate:'', fields:{'Signed By':'Joseph Whitefall','License No':'E166230'}, lines:[]};
const money = new Intl.NumberFormat('en-US',{style:'currency',currency:'USD'});
const make = (tag, value, className) => {
  const node = document.createElement(tag);
  if (value !== undefined) node.textContent = value;
  if (className) node.className = className;
  return node;
};
function inputLabel(label, input) {
  const wrapper = make('label',label);
  wrapper.append(input);
  return wrapper;
}
function oneYearLater(startDate) {
  if (!startDate) return '';
  const [year, month, day] = startDate.split('-');
  const nextYear = String(Number(year) + 1).padStart(4, '0');
  const nextDay = month === '02' && day === '29' ? '28' : day;
  return [nextYear, month, nextDay].join('-');
}
function renderForm() {
  byId('form').replaceChildren(...sections.map(([heading, fields]) => {
    const fieldset = make('fieldset');
    const grid = make('div',undefined,'fields');
    let lossAddressInput;
    let policyEndInput;
    let coverageRow;
    let group = grid;
    const contactPrefixes = new Map();
    function updateContactPrefixes(insured) {
      const firstName = state.fields[insured.name]?.trim().split(/\s+/)[0];
      for (const key of [insured.email,insured.phone]) {
        const prefix = contactPrefixes.get(key);
        prefix.textContent = firstName ? firstName+' -' : '';
        prefix.hidden = !firstName;
      }
    }
    for (const [key, label] of fields) {
      const namedInsured = insuredContacts.find(insured => insured.name === key);
      const contactInsured = insuredContacts.find(insured => insured.email === key || insured.phone === key);
      if (namedInsured || key === 'Mailing Address') {
        group = make('div',undefined,'fields policyholder-row');
        grid.append(group);
      }
      const isInternalNotes = key === internalNotesKey;
      const input = make(isInternalNotes ? 'textarea' : 'input');
      if (isInternalNotes) {
        input.rows = 10;
        input.placeholder = 'Add claim details, client comments, and internal follow-up notes.';
      } else {
        input.maxLength = 160;
      }
      if (key.startsWith('Email')) input.type = 'email';
      if (contactInsured?.phone === key) input.type = 'tel';
      if (['Date of Loss','Effective Dates','to'].includes(key)) input.type = 'date';
      input.value = state.fields[key] || '';
      if (key === 'to') policyEndInput = input;
      input.oninput = () => {
        state.fields[key] = input.value;
        if (namedInsured) updateContactPrefixes(namedInsured);
        if (key === 'Effective Dates') {
          policyEndInput.value = state.fields.to = oneYearLater(input.value);
        }
        if (key === 'Mailing Address' && state.sameAddress) {
          lossAddressInput.value = state.fields['Claim Address'] = input.value;
        }
      };
      const caption = make('span',label);
      const field = make('label');
      field.append(caption);
      if (contactInsured) {
        const box = make('span',undefined,'contact-box');
        const prefix = make('span',undefined,'contact-prefix');
        prefix.setAttribute('aria-hidden','true');
        box.append(prefix,input);
        field.append(box);
        contactPrefixes.set(key,prefix);
      } else {
        field.append(input);
      }
      if (isInternalNotes) {
        field.className = 'internal-claim-notes';
        const hint = make('span','For internal use. These notes stay in this draft and are excluded from the agreement PDF.','hint');
        hint.id = 'internalNotesHint';
        input.setAttribute('aria-describedby',hint.id);
        field.append(hint);
      }
      if (/^Cov [A-D]$/.test(key)) {
        if (!coverageRow) {
          coverageRow = make('div',undefined,'coverage-row');
          grid.append(coverageRow);
        }
        coverageRow.append(field);
        continue;
      }
      if (key !== 'Claim Address') {
        group.append(field);
        continue;
      }
      lossAddressInput = input;
      input.readOnly = state.sameAddress;
      const same = make('input');
      same.type = 'checkbox';
      same.checked = state.sameAddress;
      same.onchange = () => {
        state.sameAddress = same.checked;
        input.readOnly = same.checked;
        if (same.checked) input.value = state.fields['Claim Address'] = state.fields['Mailing Address'] || '';
      };
      const toggle = make('label',undefined,'address-toggle');
      toggle.append(same,document.createTextNode('Same as mailing address'));
      const address = make('div');
      address.append(field,toggle);
      group.append(address);
    }
    if (heading === 'Policyholders') insuredContacts.forEach(updateContactPrefixes);
    fieldset.append(make('legend',heading),grid);
    return fieldset;
  }));
}
function setView(view) {
  if (view === 'review' && !roughEstimateInput.reportValidity()) {
    setView('damage');
    roughEstimateInput.reportValidity();
    return;
  }
  for (const name of ['intake','damage','review']) byId(name).hidden = view !== name;
  for (const button of document.querySelectorAll('nav button')) {
    if (button.dataset.view === view) button.setAttribute('aria-current','step');
    else button.removeAttribute('aria-current');
  }
  if (view === 'review') { byId('signStatus').textContent=''; renderPacket(); }
  if (view === 'damage') renderDamage();
  window.scrollTo(0,0);
}
const selectedComponents = new Set();
function refreshSelection() {
  for (const tile of byId('catalog').querySelectorAll('button')) {
    tile.setAttribute('aria-checked',selectedComponents.has(tile.dataset.component));
  }
  const custom = singleLine(byId('customComponent').value);
  const count = selectedComponents.size + Number(Boolean(custom) && !selectedComponents.has(custom));
  const button = byId('addSelected');
  button.disabled = !count;
  button.textContent = count ? 'Add selected damage ('+count+')' : 'Add selected damage';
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
  let added = 0;
  for (const component of components) {
    if (state.lines.some(line => line.area===area && line.location===location && line.component.toLowerCase()===component.toLowerCase())) continue;
    state.lines.push({area,location,component,observed:''});
    added++;
  }
  for (const component of components) selectedComponents.delete(component);
  refreshSelection();
  byId('addStatus').textContent = added ? added+' added to '+location+'.' : 'Already in the scope for '+location+'.';
  renderLines();
  return true;
}
function addDrag(tile, component) {
  let gesture;
  tile.onpointerdown = event => {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    gesture = {id:event.pointerId,x:event.clientX,y:event.clientY};
    tile.setPointerCapture(event.pointerId);
  };
  tile.onpointermove = event => {
    if (gesture?.id !== event.pointerId) return;
    if (!gesture.ghost && Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y) < 10) return;
    if (!gesture.ghost) {
      gesture.ghost = make('div',component,'ghost');
      document.body.append(gesture.ghost);
      byId('drop').classList.add('dragging');
    }
    gesture.ghost.style.left = (event.clientX+12)+'px';
    gesture.ghost.style.top = (event.clientY+12)+'px';
  };
  function finish(event) {
    if (gesture?.id !== event.pointerId) return;
    const dragged = Boolean(gesture.ghost);
    gesture.ghost?.remove();
    gesture = undefined;
    byId('drop').classList.remove('dragging');
    if (event.type !== 'pointerup') return;
    if (!dragged) toggleComponent(component);
    else if (byId('drop').contains(document.elementFromPoint(event.clientX,event.clientY))) addDamage([component]);
  }
  tile.onpointerup = tile.onpointercancel = tile.onlostpointercapture = finish;
  tile.onclick = event => { if (event.detail === 0) toggleComponent(component); };
}
function renderDamage() {
  const {area} = state;
  for (const button of document.querySelectorAll('[data-area]')) button.setAttribute('aria-pressed',button.dataset.area === area);
  byId('locationLabel').textContent = area === 'Interior' ? 'Room' : 'Exterior location';
  byId('location').replaceChildren(...locations[area].map(name => new Option(name,name)),new Option('Custom location…','custom'));
  byId('customLabel').hidden = true;
  byId('addAreaOnly').hidden = true;
  byId('customComponent').value = '';
  byId('customLocation').value = '';
  byId('catalog').replaceChildren(...catalog[area].map(component => {
    const names = {'Ceiling drywall':'Ceiling drywall','Wall drywall':'Walls / drywall'};
    const button = make('button',names[component] || component);
    button.dataset.component = component;
    button.setAttribute('role','checkbox');
    addDrag(button,component);
    return button;
  }));
  clearSelection();
  renderLines();
}
function renderLines() {
  byId('scopeTitle').textContent = state.area + ' scope';
  const rows = state.lines.filter(line => line.area === state.area).map(line => {
    const row = make('div',undefined,'scope-line');
    const heading = make('div',undefined,'row-head');
    const remove = make('button','Remove');
    remove.setAttribute('aria-label','Remove '+[line.component,line.location].filter(Boolean).join(' at '));
    remove.onclick = () => { state.lines.splice(state.lines.indexOf(line),1); renderLines(); };
    heading.append(make('strong',[line.location,line.component].filter(Boolean).join(' · ')),remove);
    const notes = make('textarea');
    notes.maxLength=500; notes.rows=2; notes.value=line.observed;
    notes.oninput = () => { line.observed=notes.value; renderDescription(); };
    const label = inputLabel('Observed condition',notes);
    label.className='note';
    row.append(heading,label);
    return row;
  });
  byId('lines').replaceChildren(...(rows.length ? rows : [make('p','Select damage areas and add them, or drop a component here.')]));
  renderDescription();
}
function singleLine(text) {
  return text.trim().replace(/\s+/g, ' ');
}
function sentence(text) {
  return /[.!?]$/.test(text) ? text : text + '.';
}
function damageNarrative(includeObservations) {
  const narrative = [];
  for (const area of ['Exterior', 'Interior']) {
    const lines = state.lines.filter(line => line.area === area);
    if (!lines.length) continue;
    if (area === 'Exterior') {
      lines.sort((a, b) => Number(/^roof$/i.test(b.component)) - Number(/^roof$/i.test(a.component)));
    }
    const groups = new Map();
    for (const {component, location, observed} of lines) {
      const name = singleLine(location);
      const key = name.toLowerCase();
      if (!groups.has(key)) groups.set(key, {name, items:[]});
      const group = groups.get(key);
      const note = includeObservations && singleLine(observed || '').replace(/\.$/, '');
      if (component) {
        const item = catalog[area].includes(component) ? component.toLowerCase() : singleLine(component);
        group.items.push(item + (note ? ` (${note})` : ''));
      } else if (note) {
        group.items.push(note);
      }
    }
    const locations = [...groups.values()].map(({name, items}) =>
      sentence([name, ...items].join(', '))
    );
    narrative.push(`${area} damage includes the following areas. ${locations.join(' ')}`);
  }
  return narrative.join(' ');
}
function agreementDate(value) {
  return value?.replace(/^(\d{4})-(\d{2})-(\d{2})$/, '$2/$3/$1');
}
function renderDescription() {
  byId('description').textContent=damageNarrative(true) || 'Add damage to generate the description.';
}
function formattedRoughEstimate() {
  return state.roughEstimate === '' ? '' : money.format(Number(state.roughEstimate));
}
function renderPacket() {
  const estimate = formattedRoughEstimate();
  const values = {...state.fields, 'Adjuster Lic #':state.fields['License No']};
  for (const key of ['Date of Loss', 'Effective Dates', 'to', 'Date']) {
    values[key] = agreementDate(values[key]);
  }
  values['What Happened'] = damageNarrative(true);
  values['Rough Estimate'] = [
    damageNarrative(false), estimate && `The total rough estimate is ${estimate}.`
  ].filter(Boolean).join(' ');
  values['Number of rooms damaged']=state.lines.length ?
    String(new Set(state.lines.filter(line=>line.area==='Interior').map(line=>line.location)).size) : '';
  const agreement = agreements[state.agreement];
  const pages=agreement.fields.map((fields,index)=>{
    const paper=make('article',undefined,'paper');
    paper.setAttribute('aria-label','Contract page '+(index+1));
    const image=make('img');
    image.src=agreement.directory+'/'+(index+1)+'.png'; image.alt='Original agreement page '+(index+1);
    paper.append(image,make('div','TEST DRAFT', 'watermark'));
    let entries = [...fields];
    if (index === 1) {
      entries = entries.filter(([key]) => key !== 'Rough Estimate').map(entry =>
        entry[0] === 'What Happened' ? [entry[0], entry[1], entry[2], 562, 736] : entry
      );
    }
    if (index === 2) {
      entries.push(['Rough Estimate', 53.72, 151, 562, 373]);
    }
    if (index === 0) entries.push(['last4',404,495,470,514]);
    for (const [key,x1,y1,x2,y2] of entries) {
      if (key === internalNotesKey) continue;
      let value=values[key];
      if (index === 5 && key === 'Claim Address' && y1 < 200) value=values['Mailing Address'] || value;
      if (!value) continue;
      const isNarrative = ['What Happened', 'Rough Estimate'].includes(key);
      const overlay=make('div',value,isNarrative ? 'overlay narrative' : 'overlay');
      overlay.style.left=(100*x1/612)+'%';
      overlay.style.top=(100*y1/792)+'%';
      overlay.style.width=(100*(x2-x1)/612)+'%';
      overlay.style.height=(100*(y2-y1)/792)+'%';
      paper.append(overlay);
    }
    return paper;
  });
  byId('packet').replaceChildren(...pages);
  fitPacketText();
}
function fitPacketText() {
  if (byId('review').hidden) return true;
  let fits = true;
  for (const field of byId('packet').querySelectorAll('.overlay')) {
    field.style.fontSize = '';
    field.classList.remove('overlong');
    for (const size of [1.75, 1.65, 1.55, 1.45, 1.35, 1.30]) {
      field.style.fontSize = size + 'cqw';
      if (field.scrollHeight <= field.clientHeight) break;
    }
    if (field.classList.contains('narrative') && field.scrollHeight > field.clientHeight) {
      field.classList.add('overlong');
      fits = false;
    }
  }
  byId('packetFit').hidden = fits;
  byId('print').disabled = !fits;
  return fits;
}
window.addEventListener('resize', fitPacketText);

const roughEstimateInput = byId('roughEstimate');
roughEstimateInput.oninput = () => {
  state.roughEstimate = roughEstimateInput.validity.valid ? roughEstimateInput.value : '';
};
const customComponent = byId('customComponent');
customComponent.oninput = refreshSelection;
customComponent.onkeydown = event => {
  if (event.key === 'Enter' && !event.isComposing) byId('addSelected').click();
};
byId('addSelected').onclick = () => {
  const custom = singleLine(customComponent.value);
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
    state.agreement = button.dataset.agreement;
    for (const choice of agreementButtons) {
      choice.setAttribute('aria-pressed', choice === button);
    }
    byId('agreementLabel').textContent = button.textContent;
    if (!byId('review').hidden) {
      byId('signStatus').textContent = '';
      renderPacket();
    }
  };
}
document.querySelectorAll('[data-area]').forEach(button => button.onclick = () => {
  if (state.area === button.dataset.area) return;
  state.area=button.dataset.area; renderDamage();
});
byId('sample').onclick = () => {
  if ((state.lines.length || state.roughEstimate !== '' || state.fields['Insured Name 1'] || state.fields[internalNotesKey]) && !window.confirm('Replace the draft with sample data?')) return;
  state.sameAddress = false;
  roughEstimateInput.value = state.roughEstimate = '12500';
  state.fields={'Insured Name 1':'Jordan Example','Insured Name_2':'Taylor Example','Mailing Address':'12 Sample Lane, Parkland, FL','Claim Address':'24 Demo Lane, Parkland, FL','Email 1':'jordan@example.com','Email 2':'taylor@example.com',Claim:'TEST-1048',Policy:'DEMO-3021','Insurance Company':'Example Insurance','Date of Loss':'2026-11-10','TYPE of Loss':'Water intrusion','Signed By':'Joseph Whitefall','License No':'E166230'};
  state.lines=[
    {area:'Interior',location:'Bedroom 2',component:'Ceiling drywall',observed:'Water staining and soft drywall.'},
    {area:'Exterior',location:'Rear of home',component:'Fascia',observed:'Fascia visibly detached at rear elevation.'}
  ];
  renderForm(); setView('damage');
};
byId('print').onclick = async () => {
  await Promise.all([...byId('packet').querySelectorAll('img')].map(image=>image.decode().catch(()=>null)));
  if (fitPacketText()) window.print();
};
document.querySelectorAll('[data-sign]').forEach(button=>button.onclick=()=>{
  if (!fitPacketText()) return;
  const onsite=button.dataset.sign==='onsite';
  const email=state.fields['Email 1']?.trim();
  if (!state.fields['Insured Name 1']?.trim() || (!onsite && !email)) {
    byId('signStatus').textContent='Enter the first insured name'+(onsite ? '.' : ' and email in Claim details.');
    return;
  }
  byId('signStatus').textContent=onsite ?
    'Test handoff: open a hosted BoldSign session for '+state.fields['Insured Name 1']+'. BoldSign connection pending.' :
    'Test handoff: request a BoldSign email to '+email+'. BoldSign connection pending.';
});
renderForm();
