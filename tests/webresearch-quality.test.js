import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";
import { wrEvidenceQuality, wrNormalizeRequirement, wrScopedEvidence } from "../functions/api/webresearch.js";

test("联网证据质量评分同时检查权威性、需求匹配、时效和交叉核验",()=>{
  const requirement={title:"常住人口",queryTerms:["龙华区","常住人口","统计期"],fields:[{key:"residentPopulation",label:"常住人口"},{key:"period",label:"统计期"}],timeScope:{maxAgeMonths:36},quality:{minScore:80,minAuthority:"A",requireCrossCheck:true}};
  const high=wrEvidenceQuality({title:"龙华区常住人口统计公报",url:"https://www.sz.gov.cn/data",publisher:"深圳市统计局",publishedAt:"2026-06-01",snippet:"龙华区常住人口及统计期",authorityLevel:"A",verificationStatus:"cross_checked"},requirement,Date.parse("2026-09-01"));
  assert.ok(high.qualityScore>=80);assert.equal(high.meetsRequirement,true);
  const low=wrEvidenceQuality({title:"某论坛随笔",url:"https://example.com/post",snippet:"一些背景介绍",authorityLevel:"D",verificationStatus:"single"},requirement,Date.parse("2026-09-01"));
  assert.equal(low.meetsRequirement,false);assert.ok(low.qualityScore<high.qualityScore);
});

test("交互精化需求限制来源通道、检索预算和质量阈值",()=>{
  const refined=wrNormalizeRequirement({fields:[{key:"rent",label:"近12个月租金",dataType:"number"}],allowedChannels:["provider","knowledge_base","invalid"],timeScope:{kind:"latest",maxAgeMonths:12},geoScope:{level:"district",value:"龙华区"},quality:{minScore:95,minAuthority:"A"},budget:{maxQueries:99,maxResults:99,maxOutputTokens:99999}});
  assert.deepEqual(refined.allowedChannels,["provider","knowledge_base"]);assert.equal(refined.budget.maxQueries,2);assert.equal(refined.budget.maxResults,8);assert.equal(refined.budget.maxOutputTokens,1000);assert.equal(refined.quality.minScore,95);
});

test("联网归档读取同时保留固定字段搜寻目标和本轮采用位置",()=>{
  const scope={userId:41,researchId:"study-a",runId:"round-a",epoch:1};
  const row={id:"evi",logic_id:"gaibao:3.6:T012.monthly_unit",status:"approved",metadata:{researchScope:scope}};
  const candidate=wrScopedEvidence(row,scope);
  assert.equal(candidate.searchLogicId,row.logic_id);
  assert.equal(candidate.logic_id,"");
  assert.equal(candidate.status,"candidate");

  const approvedRule="gaibao:3.6:T012.monthly_total";
  const approved=wrScopedEvidence({...row,metadata:{...row.metadata,researchDecisions:[{scope,status:"approved",logicIds:[approvedRule]}]}},scope);
  assert.equal(approved.searchLogicId,row.logic_id);
  assert.equal(approved.logic_id,approvedRule);
  assert.equal(approved.status,"approved");
  assert.equal(wrScopedEvidence(row,{...scope,researchId:"other-study"}),null);
});

test("项目指标只刷新当前轮次的已存网页，不搜索、不重复请求、不采用切换轮次后的回执",async()=>{
  const original={userId:41,researchId:"study-a",runId:"round-a",epoch:1};
  let active=original;
  const calls=[],finish=[];
  const sandbox={
    currentProjectId:"p1",document:{readyState:"loading",addEventListener(){}},
    ResearchUI:{active:()=>true,capture:()=>active},
    fetch:async (_url,options)=>{
      calls.push(JSON.parse(options.body));
      return new Promise(resolve=>{finish.push((evidence,indicatorEvidence)=>resolve({ok:true,json:async()=>({ok:true,evidence,indicatorEvidence})}));});
    }
  };
  sandbox.window=sandbox;
  runInNewContext(readFileSync(new URL("../web-research-tools.js",import.meta.url),"utf8"),sandbox);
  const search=sandbox.WebResearch;
  const first=search.loadFieldEvidence(),duplicate=search.loadFieldEvidence();
  assert.deepEqual(calls,[{action:"listEvidence",projectId:"p1",researchScope:original,includeIndicators:true}]);
  finish[0]([{id:"saved-web",status:"candidate"}],[{id:"saved-web",status:"candidate"},{id:"listing-outside-general-archive",status:"candidate"}]);
  assert.equal(Array.from((await first).rows,row=>row.id).join(','),"saved-web,listing-outside-general-archive");
  assert.equal((await duplicate).rows[0].id,"saved-web");
  assert.equal((await search.loadFieldEvidence()).rows[0].id,"saved-web");
  assert.equal(calls.length,1);

  const refresh=search.loadFieldEvidence({force:true});
  active={...active,runId:"round-b",epoch:2};
  const newRound=search.loadFieldEvidence();
  finish[2]([{id:"current-web",status:"candidate"}]);
  assert.equal((await newRound).rows[0].id,"current-web");
  assert.equal(search.fieldEvidence().scope.runId,"round-b");
  assert.equal(calls.length,3);
  // A late response from the old round must still fail identity checking.
  const rejectOld=assert.rejects(refresh,/轮次已切换/);
  finish[1]([{id:"late-old-round",status:"candidate"}]);
  await rejectOld;
  assert.equal(search.fieldEvidence().rows[0].id,"current-web");
});
