const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const source=fs.readFileSync('docs/app.js','utf8');
const event={preventDefault(){}};
const base=(id,kind,amount,more={})=>({id,kind,amount,date:'2026-11-03',created:'2026-11-03T12:00:00Z',account:'digital',category:'Prueba '+id,description:'',...more});
const debt=(id,direction,amount=75000)=>base(id,'debt',amount,{direction});
const payment=(id,debtId,amount,more={})=>base(id,'payment',amount,{debtId,...more});
function app(records=[]){
 const elements=new Map();
 function el(id){if(!elements.has(id))elements.set(id,{value:'',textContent:'',disabled:false,dataset:{},elements:{transferOrigin:{value:'cash'}},classList:{add(){},remove(){},toggle(){}},contains(){return false},reset(){},showModal(){this.open=true},close(){},focus(){},querySelectorAll(){return []}});return elements.get(id)}
 const sandbox={Intl,Date,Math,Number,String,Map,Set,Promise,crypto:{randomUUID},console,confirm:()=>true,setTimeout:()=>0,clearTimeout(){},document:{getElementById:el,activeElement:null,querySelectorAll:()=>[]}};
 vm.createContext(sandbox);
 const hooks=`
 globalThis.api={
  configure(records){entries=records.slice();globalThis.saved=new Map(records.map(x=>[x.id,x]));transaction=async(mode,fn)=>fn({put:x=>globalThis.saved.set(x.id,x),delete:id=>globalThis.saved.delete(id)});refresh=async()=>{entries=[...globalThis.saved.values()]};},
  context(section,category){view=section;categoryKind=category},openContextForm,openForm,adjustForm,syncDateDisplay,setDateValue,edit(record){editing=record},saveForm,visualType,visualLabel,entryHtml,accountBalance,categoryItems,debtBalance,debtsAvailable,summary,validEntry,validateBackup,
  setMonth(value){month=value},getEntries(){return entries},debtRows,debtRowHtml,debtPaymentRemaining,saveDebtPayment,
  editFixed(record){fixedEditing=record},saveFixed,removeFixedPlan,eligiblePlans,fixedCategoryRows,
  direct(id,original=null){debtPaymentState={debtId:id,original}}
 };
 `;
 vm.runInContext(source.replace('\ninit();','\n'+hooks),sandbox);
 const api=sandbox.api;api.configure(records);
 for(const [id,value] of Object.entries({entryKind:'payment',entryAmount:'',entryDate:'2026-11-04',entryAccount:'digital',entryCategory:'',entryDescription:'',debtAction:'settle'}))el(id).value=value;
 return {api,el,setForm(values){for(const [id,value] of Object.entries(values))el(id).value=value}};
}

test('los vencimientos pendientes van por fecha efectiva y los pagos quedan después',()=>{
 const plans=[
  base('late','fixed_plan',1000,{dueDay:31}),
  base('soon','fixed_plan',3000,{dueDay:6}),
  base('paid','fixed_plan',2000,{dueDay:1})
 ];
 const paid=base('expense','expense',2000,{category:plans[2].category,expenseClass:'fixed',date:'2027-02-01'});
 const {api}=app([...plans,paid]);
 api.setMonth('2027-02');
 const rows=api.fixedCategoryRows(api.eligiblePlans(),[paid]);
 assert.deepEqual(Array.from(rows,row=>[row.id,row.date]),[
  ['soon','2027-02-06'],['late','2027-02-28'],['paid','2027-02-01']
 ]);
});

test('editar el concepto del plan conserva el pago asociado y su importe',async()=>{
 const plan=base('plan','fixed_plan',60000,{category:'Internet',dueDay:6,date:'2026-11-01'});
 const paid=base('expense','expense',55000,{category:'internet',expenseClass:'fixed'});
 const {api,setForm}=app([plan,paid]);
 api.setMonth('2026-11');
 api.editFixed(plan);
 setForm({fixedName:'Fibra',fixedAmount:'65000',fixedDay:'12',fixedFrom:'2026-11'});
 await api.saveFixed(event);
 const [updated]=api.eligiblePlans();
 assert.equal(updated.category,'Fibra');
 assert.equal(updated.due,'2026-11-12');
 assert.equal(updated.amount,65000);
 assert.equal(updated.status,'paid');
 assert.equal(updated.paid,55000);
 assert.equal(api.accountBalance('2026-11-30').digital,-55000);
});

test('eliminar una recurrencia retira sus versiones y conserva los pagos en la lista',async()=>{
 const plan=base('plan','fixed_plan',60000,{category:'Internet',dueDay:6,date:'2026-11-01'});
 const replacement=base('plan-next','fixed_plan',65000,{category:'INTERNET',dueDay:12,date:'2026-12-01'});
 const paid=base('expense','expense',55000,{category:'Internet',expenseClass:'fixed'});
 const {api}=app([plan,replacement,paid]);
 api.setMonth('2026-12');
 await api.removeFixedPlan(replacement.id);
 assert.equal(api.eligiblePlans().length,0);
 assert.deepEqual(Array.from(api.getEntries(),entry=>entry.id),[paid.id]);
 assert.equal(api.fixedCategoryRows([],[paid])[0].scheduled,false);
});
for(const direction of ['payable','receivable']){
 test(`${direction}: abono y pago total ajustan disponible, resumen y categoría`,async()=>{
  const d=debt('d',direction),initial=base('income','income',200000),{api,el,setForm}=app([initial,d]);
  setForm({entryDebt:'d',entryAmount:'25000',debtAction:'payment'});
  await api.saveForm(event);
  const sign=direction==='payable'?-1:1;
  assert.equal(api.accountBalance('2026-11-30').digital,200000+sign*25000);
  assert.equal(api.categoryItems(direction)[0].amount,50000);
  setForm({debtAction:'settle',entryAmount:'999999'});
  await api.saveForm(event);
  assert.equal(api.accountBalance('2026-11-30').digital,200000+sign*75000);
  assert.equal(api.debtBalance(d),0);
  assert.equal(api.categoryItems(direction).length,0);
  const payments=api.getEntries().filter(x=>x.kind==='payment');
  assert.equal(payments.length,2);assert.equal(payments[1].amount,50000);
  assert.ok(api.getEntries().some(x=>x.id==='d'),'se conserva la deuda original');
  assert.equal(api.summary()[direction==='payable'?'expenses':'income'],direction==='payable'?75000:275000);
  assert.equal(el('formError').textContent,'');
 });
}
test('el pago total usa la cuenta seleccionada y no cambia la otra dirección',async()=>{
 const {api,setForm}=app([debt('a','payable'),debt('b','receivable')]);
 setForm({entryDebt:'a',entryAccount:'cash'});await api.saveForm(event);
 assert.equal(api.accountBalance('2026-11-30').cash,-75000);
 assert.equal(api.accountBalance('2026-11-30').digital,0);
 assert.equal(api.categoryItems('payable').length,0);
 assert.equal(api.categoryItems('receivable')[0].amount,75000);
});
test('editar un abono excluye su importe anterior y permite reabrir la deuda',async()=>{
 const d=debt('d','payable'),first=payment('p1','d',25000),last=payment('p2','d',50000);
 const {api,setForm}=app([d,first,last]);api.edit(last);
 setForm({entryDebt:'d',debtAction:'payment',entryAmount:'30000'});await api.saveForm(event);
 assert.equal(api.categoryItems('payable')[0].amount,20000);
 assert.equal(api.accountBalance('2026-11-30').digital,-55000);
 setForm({debtAction:'settle'});await api.saveForm(event);
 assert.equal(api.getEntries().find(x=>x.id==='p2').amount,50000);
 assert.equal(api.getEntries().length,3);
 assert.equal(api.categoryItems('payable').length,0);
});
test('se rechaza un abono excesivo y no se altera el disponible',async()=>{
 const {api,el,setForm}=app([debt('d','payable'),payment('p','d',50000)]);
 setForm({entryDebt:'d',debtAction:'payment',entryAmount:'26000'});await api.saveForm(event);
 assert.match(el('formError').textContent,/supera el saldo/);
 assert.equal(api.getEntries().length,2);
 assert.equal(api.accountBalance('2026-11-30').digital,-50000);
});
test('dos envíos simultáneos registran un solo pago',async()=>{
 const {api,setForm}=app([debt('d','payable')]);setForm({entryDebt:'d'});
 await Promise.all([api.saveForm(event),api.saveForm(event)]);
 assert.equal(api.getEntries().filter(x=>x.kind==='payment').length,1);
 assert.equal(api.accountBalance('2026-11-30').digital,-75000);
});
test('la categoría refleja el saldo de cada mes y reserva abonos futuros',async()=>{
 const d=debt('d','receivable'),{api,setForm}=app([d,payment('future','d',25000,{date:'2026-12-05'})]);
 assert.equal(api.debtsAvailable('2026-11-04')[0].remaining,50000);
 setForm({entryDebt:'d'});await api.saveForm(event);
 assert.equal(api.accountBalance('2026-11-30').digital,50000);
 assert.equal(api.categoryItems('receivable')[0].amount,25000);
 api.setMonth('2026-12');assert.equal(api.categoryItems('receivable').length,0);
 assert.equal(api.accountBalance('2026-12-31').digital,75000);
});
test('respaldos previos mantienen deudas, transferencias y pagos sin migración',()=>{
 const records=[base('i','income',200000),debt('d','payable'),payment('p','d',25000),base('t','transfer',30000,{target:'cash'})];
 const {api}=app(records);
 assert.doesNotThrow(()=>api.validateBackup({application:'Cash-Control-MiniApp',version:1,entries:records}));
 assert.equal(api.accountBalance('2026-11-30').digital,145000);
 assert.equal(api.accountBalance('2026-11-30').cash,30000);
 assert.equal(api.categoryItems('payable')[0].amount,50000);
});

for(const direction of ['receivable','payable']){
 test(`${direction}: formulario directo guarda un abono y salda solo la deuda elegida`,async()=>{
  const d=debt('a',direction),other=debt('b',direction),{api,el,setForm}=app([d,other]);
  api.direct('a');setForm({debtPaymentAmount:'25000',debtPaymentDate:'2026-11-04',debtPaymentAccount:'cash',debtPaymentNote:'Prueba'});
  await api.saveDebtPayment(event);
  assert.equal(api.debtRows(direction).length,2);
  assert.equal(api.debtRows(direction).find(x=>x.entry.id==='a').remaining,50000);
  api.direct('a');setForm({debtPaymentAmount:String(api.debtPaymentRemaining())});await api.saveDebtPayment(event);
  assert.equal(api.debtRows(direction).length,1);assert.equal(api.debtRows(direction)[0].entry.id,'b');
  assert.equal(api.debtRows(null,'2026-11-30',true).length,1);
  assert.equal(api.accountBalance('2026-11-30').cash,direction==='payable'?-75000:75000);
  assert.equal(el('debtPaymentError').textContent,'');
 });
}
test('formulario directo rechaza sobreabonos y conserva el borrador',async()=>{
 const {api,el,setForm}=app([debt('a','payable')]);api.direct('a');
 setForm({debtPaymentAmount:'75001',debtPaymentDate:'2026-11-04',debtPaymentAccount:'digital',debtPaymentNote:''});
 await api.saveDebtPayment(event);assert.match(el('debtPaymentError').textContent,/supera el saldo/);
 assert.equal(el('debtPaymentAmount').value,'75001');assert.equal(api.getEntries().length,1);
});
test('editar un abono desde el formulario directo excluye el valor anterior',async()=>{
 const d=debt('a','receivable'),p=payment('p','a',25000),{api,setForm}=app([d,p]);api.direct('a',p);
 assert.equal(api.debtPaymentRemaining(),75000);
 setForm({debtPaymentAmount:'40000',debtPaymentDate:'2026-11-04',debtPaymentAccount:'digital',debtPaymentNote:''});await api.saveDebtPayment(event);
 assert.equal(api.getEntries().length,2);assert.equal(api.debtBalance(d),35000);assert.equal(api.accountBalance('2026-11-30').digital,40000);
});
test('las filas mantienen separadas deudas que comparten concepto y escapan su texto',()=>{
 const a=debt('a','payable'),b=debt('b','payable');a.category=b.category='<Cliente & prueba>';
 const {api}=app([a,b]);const rows=api.debtRows('payable');assert.equal(rows.length,2);
 assert.match(api.debtRowHtml(rows[0]),/data-pay="a"/);assert.match(api.debtRowHtml(rows[1]),/data-pay="b"/);
 assert.doesNotMatch(api.debtRowHtml(rows[0]),/<Cliente/);assert.match(api.debtRowHtml(rows[0]),/&lt;Cliente &amp; prueba&gt;/);
});
test('el formulario directo protege contra doble envío',async()=>{
 const {api,setForm}=app([debt('a','payable')]);api.direct('a');
 setForm({debtPaymentAmount:'75000',debtPaymentDate:'2026-11-04',debtPaymentAccount:'digital',debtPaymentNote:''});
 await Promise.all([api.saveDebtPayment(event),api.saveDebtPayment(event)]);
 assert.equal(api.getEntries().filter(x=>x.kind==='payment').length,1);assert.equal(api.accountBalance('2026-11-30').digital,-75000);
});


test('contextual plus opens each category without changing saved records',()=>{
 for(const [category,kind] of [['income','income'],['variable','expense'],['receivable','debt'],['payable','debt']]){
  const {api,el}=app();api.context('categories',category);api.openContextForm();
  assert.equal(el('entryDialog').open,true);assert.equal(el('entryKind').value,kind);
  if(kind==='expense')assert.equal(el('expenseClass').value,'variable');
  if(kind==='debt'){
   assert.equal(el('entryDirection').value,category);assert.equal(el('debtAction').value,'new');
   el('entryKind').value='payment';el('debtAction').value='payment';api.adjustForm();
   assert.equal(el('entryDirection').value,category);
  }
  assert.equal(api.getEntries().length,0);
 }
 const {api,el}=app();api.context('categories','fixed');api.openContextForm();
 assert.equal(el('fixedDialog').open,true);assert.equal(el('fixedDialogTitle').textContent,'Nuevo gasto fijo');
 api.context('dashboard','payable');api.openContextForm();assert.equal(el('entryKind').value,'income');
});


test('transfer form moves the amount between accounts in both directions',async()=>{
 for(const [origin,target,expected] of [
  ['cash','digital',{cash:75000,digital:425000}],
  ['digital','cash',{cash:125000,digital:375000}]
 ]){
  const {api,el,setForm}=app([
   base('cash','income',100000,{account:'cash'}),
   base('digital','income',400000)
  ]);
  api.openForm('transfer');
  assert.equal(el('entryForm').elements.transferOrigin.value,'cash');
  el('entryForm').elements.transferOrigin.value=origin;
  setForm({entryAmount:'25.000',entryCategory:'Otro concepto',entryDescription:'Otra nota'});
  await api.saveForm(event);
  const records=api.getEntries();
  assert.equal(records.length,3);
  const saved=records.find(item=>item.kind==='transfer');
  assert.equal(saved.account,origin);
  assert.equal(saved.target,target);
  assert.equal(saved.amount,25000);
  assert.equal(saved.category,'');
  assert.equal(saved.description,'');
  assert.deepEqual({...api.accountBalance('9999-12-31')},expected);
 }
});

test('editing an existing transfer preserves its date and replaces its balance effect',async()=>{
 const original=base('transfer','transfer',10000,{target:'cash',description:'Retiro anterior'});
 const {api,el,setForm}=app([base('income','income',100000),original]);
 api.openForm('transfer',original);
 assert.equal(el('entryForm').elements.transferOrigin.value,'digital');
 setForm({entryAmount:'20.000'});
 await api.saveForm(event);
 assert.equal(api.getEntries().length,2);
 const saved=api.getEntries().find(item=>item.id===original.id);
 assert.equal(saved.date,original.date);
 assert.equal(saved.description,original.description);
 assert.deepEqual({...api.accountBalance('9999-12-31')},{digital:80000,cash:20000});
});


test('V18 distinguishes every operation without changing stored records or balances',()=>{
 const records=[
  base('income','income',350000),base('variable','expense',25000,{expenseClass:'variable'}),
  base('fixed','expense',80000,{expenseClass:'fixed'}),debt('payable','payable',250000),
  debt('receivable','receivable',70000),payment('abono','payable',50000),
  base('transfer','transfer',100000,{target:'cash'})
 ];
 const {api}=app(records);const before=JSON.stringify(api.getEntries());
 assert.deepEqual(records.map(api.visualType),['income','variable','fixed','payable','receivable','payable','transfer']);
 for(const x of records){const html=api.entryHtml(x);assert.ok(html.includes('tone-'+api.visualType(x)));assert.ok(html.includes(api.visualLabel(x)))}
 assert.equal(api.accountBalance('2026-11-30').digital,95000);
 assert.equal(api.accountBalance('2026-11-30').cash,100000);
 assert.equal(JSON.stringify(api.getEntries()),before);
});

test('V18 entry accent follows expense class and debt direction without saving',()=>{
 const {api,el,setForm}=app([]);
 for(const [kind,expenseClass,entryDirection,tone] of [
  ['income','variable','receivable','income'],['expense','variable','receivable','variable'],
  ['expense','fixed','receivable','fixed'],['debt','variable','payable','payable'],
  ['payment','variable','receivable','receivable'],['transfer','variable','payable','transfer']
 ]){
  setForm({entryKind:kind,expenseClass,entryDirection,debtAction:'new'});api.adjustForm();
  assert.equal(el('entryDialog').dataset.tone,tone);
 }
 assert.equal(api.getEntries().length,0);
});

test('V18 service worker only retires Cash Control caches and uses current assets',async()=>{
 const sw=fs.readFileSync('docs/sw.js','utf8'),handlers={},deleted=[],opened=[];
 const context={self:{addEventListener:(n,f)=>handlers[n]=f,skipWaiting:async()=>{},clients:{claim:async()=>{}}},
 caches:{open:async n=>({addAll:async urls=>opened.push([n,...urls])}),keys:async()=>['cash-control-br-local-2026-11-v17.19','cash-control-br-local-2026-11-v18.6','other-miniapp-cache'],delete:async n=>{deleted.push(n)}},Promise};
 vm.runInNewContext(sw,context);
 let task;handlers.install({waitUntil:p=>task=p});await task;
 handlers.activate({waitUntil:p=>task=p});await task;
 assert.deepEqual(deleted,['cash-control-br-local-2026-11-v17.19']);
 assert.ok(opened[0].includes('./styles.css?v=18.6'));assert.ok(opened[0].includes('./app.js?v=18.5'));
 assert.ok(opened[0].includes('./experience.js?v=18.4'));
 assert.ok(!/indexedDB|deleteDatabase/.test(sw));
});


test('V18.3 all date and account pairs render inside identical fixed-height shells',()=>{
 const html=fs.readFileSync('docs/index.html','utf8'),css=fs.readFileSync('docs/styles.css','utf8');
 for(const id of ['entryDate','debtPaymentDate','quickPayDate','fixedFrom']){
  assert.match(html,new RegExp('<span class="control-shell date-shell"><input[^>]+id="'+id+'"'));
 }
 for(const id of ['entryAccount','debtPaymentAccount','quickPayAccount']){
  assert.match(html,new RegExp('<span class="control-shell select-shell"><select[^>]+id="'+id+'"'));
 }
 assert.match(css,/\.control-shell\{[^}]*height:48px;min-height:48px;max-height:48px/);
 assert.match(css,/\.control-shell>select\{[^}]*border:0!important/);
 assert.ok(html.includes('V18.6'));
});

test('V18.4 all ordinary editable fields use the shared shell, and cached assets match HTML',()=>{
 const html=fs.readFileSync('docs/index.html','utf8'),sw=fs.readFileSync('docs/sw.js','utf8');
 for(const id of ['entryCategory','entryDescription','debtPaymentAmount','debtPaymentNote','quickPayAmount','variableCategoryName','fixedName','fixedAmount','fixedDay']){
  assert.match(html,new RegExp('<span class="control-shell"><input[^>]+id="'+id+'"'));
 }
 for(const id of ['debtAction','entryDebt','variableCategoryPicker']){
  assert.match(html,new RegExp('<span class="control-shell select-shell"><select[^>]+id="'+id+'"'));
 }
 for(const m of html.matchAll(/(?:src|href)="(\.\/[^"]+\?v=[^"]+)"/g))assert.ok(sw.includes('"'+m[1]+'"'),m[1]);
});

test('V18.4 custom discard prompt keeps drafts unless explicitly confirmed',async()=>{
 const input={id:'entryAmount',value:'35000',checked:false};
 let closes=0,focuses=0;
 const focus={isConnected:true,focus(){focuses++}};
 const parent={open:true,dataset:{},querySelectorAll:()=>[input],close(){this.open=false;closes++}};
 const confirmDialog={open:false,showModal(){this.open=true},close(){this.open=false}};
 const doc={getElementById(id){return id==='discardDialog'?confirmDialog:id==='keepEditing'?focus:null},activeElement:focus};
 const sandbox={window:{},document:doc,Motion:{sheet:async()=>{}},console,confirm(){throw new Error('native confirm should not run')}};
 vm.createContext(sandbox);
 const source=fs.readFileSync('docs/experience.js','utf8').replace('return {init,navigate,beforeRender','globalThis.discardTest={dialogs,requestClose,finishDiscard};return {init,navigate,beforeRender');
 vm.runInContext(source,sandbox);
 const api=sandbox.discardTest;
 api.dialogs.set(parent,{draft:JSON.stringify([[input.id,input.value,input.checked]])});
 input.value='50000';api.requestClose(parent);assert.equal(confirmDialog.open,true);assert.equal(parent.open,true);
 api.finishDiscard(false);assert.equal(confirmDialog.open,false);assert.equal(parent.open,true);assert.equal(input.value,'50000');assert.equal(closes,0);assert.ok(focuses>0);
 api.requestClose(parent);api.finishDiscard(true);await Promise.resolve();await Promise.resolve();assert.equal(parent.open,false);assert.equal(closes,1);
 parent.open=true;parent.dataset={saving:'true'};api.requestClose(parent);assert.equal(confirmDialog.open,false);assert.equal(parent.open,true);
});

test('V18.5 date labels stay synchronized with native input values, including month fields',()=>{
 const {api,el}=app([]);
 api.setDateValue('entryDate','2027-01-01');
 assert.equal(el('entryDate').value,'2027-01-01');
 assert.equal(el('entryDateDisplay').textContent,'01/01/2027');
 el('entryDate').value='2027-12-09';api.syncDateDisplay('entryDate');
 assert.equal(el('entryDateDisplay').textContent,'09/12/2027');
 api.setDateValue('fixedFrom','2027-01');
 assert.equal(el('fixedFromDisplay').textContent,'enero de 2027');
 api.setDateValue('quickPayDate','');
 assert.equal(el('quickPayDateDisplay').textContent,'Seleccionar fecha');
 const html=fs.readFileSync('docs/index.html','utf8'),css=fs.readFileSync('docs/styles.css','utf8');
 for(const id of ['entryDate','debtPaymentDate','quickPayDate','fixedFrom']){
  assert.ok(html.includes('id="'+id+'Display" aria-hidden="true"'));
 }
 assert.match(css,/date-display\{[^}]*display:flex;align-items:center/);
 assert.match(css,/date-shell\[data-display-ready=true\]>input\{[^}]*opacity:0/);
});

test('V18.6 dashboard metrics use category strokes without tinting cards or icon backplates',()=>{
 const css=fs.readFileSync('docs/styles.css','utf8');
 assert.ok(css.includes('#dashboardView .compact-metrics .metric[data-home-category] .metric-icon{background:var(--surface2);color:var(--muted)}'));
 for(const k of ['income','variable','fixed','payable'])assert.ok(css.includes('#dashboardView .compact-metrics .metric[data-home-category='+k+'] .metric-icon{color:var(--'+k+')}'));
});
