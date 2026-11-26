// Offline integration fixtures for the downloaded private builder model. No provider calls.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const dir = process.argv[2];
const ctx = vm.createContext({});
const fixtureOptionsPath = path.join(dir, 'fixture-options.json');
const fixtureOptions = fs.existsSync(fixtureOptionsPath) ? JSON.parse(fs.readFileSync(fixtureOptionsPath, 'utf8')) : {};
vm.runInContext('const fixtureOptions = ' + JSON.stringify(fixtureOptions), ctx);
const loadOrderPath = path.join(dir, 'load-order.json');
const loadOrder = fs.existsSync(loadOrderPath) ? JSON.parse(fs.readFileSync(loadOrderPath, 'utf8')) : ['fields.js', 'agreement-fields.js', 'templates-2026-11-24.js', 'model.js'];
for (const f of loadOrder.filter(f => f === 'fields.js' || f === 'agreement-fields.js' || f === 'model.js' || f.startsWith('templates-'))) {
  vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), ctx, {filename: f});
}
const app = fs.readFileSync(path.join(dir, 'app.js'), 'utf8');
const fieldDeclaration = app.match(/const fieldSets = \{[\s\S]*?\n\};/);
if (!fieldDeclaration) throw new Error('Current field-set declaration not found');
vm.runInContext('const M = PajoeFieldAgreements;\n' + fieldDeclaration[0], ctx);
const result = vm.runInContext(`(() => {
  const M = PajoeFieldAgreements;
  const state = M.createState();
  Object.assign(state.client.fields, {
    'Insured Name 1': 'Jordan Example', 'Insured Name_2': 'Taylor Example',
    'Email 1': 'jordan@example.invalid', 'Email 2': 'taylor@example.invalid',
    'Cell': '9545550101', 'WorkOther': '3215550102',
    'Mailing Address': '12 Sample Lane, Parkland, FL 33076',
    'Claim Address': '24 Demo Lane, Palm Bay, FL 32907',
    'Signed By': 'Joseph Whitefall', 'License No': 'E166230',
    'Adjuster Email': 'adjuster@example.invalid',
    'Apprentice': 'Riley Example', 'Apprentice Lic #': 'QA00001',
    'Apprentice Email': 'apprentice@example.invalid',
    'DOB': '1970-01-02', 'POB': 'Miami, FL',
    'DOB - 2': '1972-03-04', 'POB 2': 'Tampa, FL'
  });
  if (M.signerErrors(M.namedSigners(state)).length) throw new Error('Fixture signers rejected');
  const fields = Object.fromEntries(M.AGREEMENT_KEYS.map(a => [a, fieldSets[M.AGREEMENTS[a].template]]));
  const packets = [];
  for (const agreement of M.AGREEMENT_KEYS) {
    state.client.fields['Signed By'] = agreement === 'flood' ? 'Morgan Example' : 'Joseph Whitefall';
    state.client.fields['License No'] = agreement === 'flood' ? 'QA76543' : 'E166230';
    const d = M.ensureDraft(state, agreement, () => 'qa-' + agreement + '-20261124');
    Object.assign(d, fixtureOptions[agreement]?.draft || {});
    Object.assign(d.fields, fixtureOptions[agreement]?.fields || {});
    Object.assign(d.fields, {'Date of Loss': '2026-10-05', 'TYPE of Loss': agreement === 'flood' ? 'Flood Damage' : 'Pipe break',
      'Insurance Company': 'Example Flood Insurance', 'Policy': 'QA-POLICY-123', 'Claim': 'QA-CLAIM-456', 'Cov A': '125000', 'Deductible': '2500'});
    d.lines = [{area:'Interior',location:'Kitchen',component:'Ceiling drywall',observed:'Water staining.',
      action:'Replace',paint:{prep:true,primer:true,twoCoats:true}}];
    d.roughEstimate = '125000';
    d.publicNotes = 'QA public note for agreement.';
    d.internalNotes = 'PRIVATE_QA_OMIT_20261124';
    if (agreement === 'ale') {
      d.lossOverride = true;
      d.lossAddress = '88 Claim Lane, Palm Bay, FL 32907';
    }
    const values = M.packetValues(state, agreement);
    const overlays = M.buildOverlays(values, fields[agreement], (text,size) => text.length*size*0.56, M.AGREEMENTS[agreement].template);
    if (overlays.some(o => !o.fits)) throw new Error('Fixture overflow: ' + agreement);
    const body = {agreement,template:M.AGREEMENTS[agreement].template,overlays:overlays.map(o => ({page:o.page,rect:o.rect,lines:o.lines,size:o.size,lh:o.lh,align:o.align}))};
    if (JSON.stringify(body).includes(d.internalNotes)) throw new Error('Internal note leaked');
    packets.push({agreement,pages:M.TEMPLATES[body.template].pages,directory:M.TEMPLATES[body.template].directory,
      lossAddress:agreement === 'ale' ? d.lossAddress : state.client.fields['Claim Address'],
      adjuster:state.client.fields['Signed By'],license:state.client.fields['License No'],
      modelIssues:M.packetIssues(state,agreement),rawOverlays:overlays,body});
  }
  return {roles:M.namedSigners(state).map(s => s.role),packets};
})()`, ctx);
process.stdout.write(JSON.stringify(result));
