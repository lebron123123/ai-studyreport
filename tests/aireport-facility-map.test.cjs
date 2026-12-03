const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const source=fs.readFileSync('aireport.js','utf8');
const fn=source.slice(source.indexOf('async function airConfirmLocation(){'),source.indexOf('async function airSkipLocation(){'));
test('confirmed primary opens companion map without awaiting it or blocking survey',async()=>{
 const calls=[],context={aiReportSiteSearches:[{name:'测试项目',role:'primary',candidates:[{location:'114,22.6'}]}],document:{querySelector:()=>({value:'0'})},project:{},aiReportChat:[],airGenerationFlowLocked:()=>false,airPush:()=>{},airSetBusy:()=>{},airSaveState:()=>{},openProjectCityMap:p=>{calls.push(['map',p.location]);return new Promise(()=>{});},airRunSurvey:async p=>calls.push(['survey',p.location]),airRunSecondarySurveys:async()=>{},airRunSuggest:async()=>calls.push(['suggest']),alert:()=>{},confirm:()=>true};
 vm.createContext(context);vm.runInContext(fn,context);await context.airConfirmLocation();
 assert.deepEqual(calls,[['map','114,22.6'],['survey','114,22.6'],['suggest']]);
 context.aiReportSiteSearches=[];calls.length=0;await context.airConfirmLocation();assert.deepEqual(calls,[['suggest']]);
});
test('completed report does not restart location confirmation',async()=>{
 const context={airGenerationFlowLocked:()=>true};vm.createContext(context);vm.runInContext(fn,context);
 await context.airConfirmLocation();
});
test('changing a location does not move saved map results to the new coordinates',async()=>{
 const previous={name:'测试项目',role:'primary',location:'114,22.6',poiDesc:'轨道交通：原站（约0.3km）',
  poiSurvey:{location:'114,22.6',observedAt:'2026-11-25T01:00:00.000Z'},competitors:[{name:'原竞品'}]};
 const context={aiReportSiteSearches:[{...previous,candidates:[{location:'114.02,22.6'}]}],
  document:{querySelector:()=>({value:'0'})},project:{},aiReportChat:[],airGenerationFlowLocked:()=>false,
  airPush:()=>{},airSetBusy:()=>{},airSaveState:()=>{},airRunSurvey:async()=>{},
  airRunSecondarySurveys:async()=>{},airRunSuggest:async()=>{}};
 vm.createContext(context);vm.runInContext(fn,context);await context.airConfirmLocation();
 const [site]=context.project.analysisSites;
 assert.equal(site.location,'114.02,22.6');
 assert.equal(site.poiDesc,undefined);
 assert.equal(site.poiSurvey,undefined);
 assert.equal(site.competitors,undefined);
});
