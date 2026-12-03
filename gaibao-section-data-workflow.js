/* UI adapters keep confirmed business choices with the research snapshot. */
(function(root){
  'use strict';
  let saving=false;
  function scope(){return root.ResearchUI?.active()?root.ResearchUI.capture('calculation'):null;}
  function same(a,b){return a&&b&&['userId','researchId','runId','epoch'].every(k=>a[k]===b[k]);}
  function conditionDecisions(){
    const token=scope(),record=typeof projectWorkflow==='undefined'?null:projectWorkflow?.sectionDataDecisions;
    return same(token,record?.scope)?{...record.values}:{};
  }
  function reportMethodPlan(){
    const token=scope(),record=typeof projectWorkflow==='undefined'?null:projectWorkflow?.sectionDataDecisions;
    return same(token,record?.scope) && record.version===root.GaibaoSectionDataStandard.version
      ? root.GaibaoAutoApplicability?.normalizeReportMethodPlan(record.reportMethodPlan) || null : null;
  }
  async function saveConditionDecision(id,value){
    if(!Object.hasOwn(root.GaibaoSectionDataStandard.conditions,id)||![true,false,null].includes(value))throw new Error('适用条件无效。');
    return saveConditionRecord({id,value});
  }
  async function saveReportMethodPlan(plan){
    const normalized=root.GaibaoAutoApplicability?.normalizeReportMethodPlan(plan);
    if(plan!==null && !normalized)throw new Error('报告分析方法范围无效，请刷新后重选。');
    return saveConditionRecord({reportMethodPlan:normalized || null});
  }
  async function saveConditionRecord(change){
    if(saving)throw new Error('上一项适用条件正在保存，请稍后再确认。');
    const token=scope();if(!token)throw new Error('请先打开本项目研究轮次。');
    saving=true;
    try{
    await root.ResearchUI.guard(token);
    if(!same(token,scope())||!root.ResearchUI.editable())throw new Error('当前轮次或权限已变化，请重新打开。');
    const previous=projectWorkflow.sectionDataDecisions,values=conditionDecisions();
    const {id,value}=change;
    if(id){if(value===null)delete values[id];else values[id]=value;}
    const methodPlan=id?reportMethodPlan():change.reportMethodPlan;
    const next={version:root.GaibaoSectionDataStandard.version,scope:{userId:token.userId,researchId:token.researchId,runId:token.runId,epoch:token.epoch},values,
      ...(methodPlan?{reportMethodPlan:methodPlan}:{}),
      history:[...(same(token,previous?.scope)?previous.history||[]:[]),{...change,at:new Date().toISOString(),by:token.userId}]};
    projectWorkflow.sectionDataDecisions=next;
    try{
      if(await airSaveState()===false)throw new Error('适用条件尚未保存成功，请重试；原确认仍保留。');
      if(!same(token,scope()))throw new Error('保存期间已切换研究，未在新研究中应用。');
    }catch(error){if(same(token,scope())&&projectWorkflow.sectionDataDecisions===next)projectWorkflow.sectionDataDecisions=previous;throw error;}
    root.GaibaoSectionDataUI.fieldsChanged(token);
    }finally{saving=false;}
  }
  function notify(stage,status='updated',message='',refresh=false){
    const token=scope() || (typeof currentProjectId!=='undefined' && currentProjectId ? {projectId:currentProjectId}:null);
    if(!token)return;
    root.GaibaoSectionDataUI?.notify({stage,status,message,scope:token,refresh});
  }
  root.GaibaoSectionDataWorkflow={conditionDecisions,saveConditionDecision,reportMethodPlan,saveReportMethodPlan,notify};
})(globalThis);
