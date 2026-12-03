// 账号与云端项目库模块 —— 从 index.html 内联脚本拆分而来（登录态、云端自动保存、项目管理面板、应用启动引导）
function saveProject(){
  readKbFromDom();
  const g=id=>{const e=document.getElementById(id);return e?e.value:"";};
  project.name=g("f_name"); project.owner=g("f_owner"); project.type=g("f_type");
  project.location=g("f_location"); project.scale=g("f_scale"); project.desc=g("f_desc");
  readCpFromDom();
  project.poiDesc=g("f_poiDesc");
  if(document.getElementById("poiKw")) project.poiKw=document.getElementById("poiKw").value.trim();
  project.targetGroup=g("f_targetGroup"); project.industryDesc=g("f_industryDesc");
  project.unitPlan=g("f_unitPlan"); project.rentPlan=g("f_rentPlan");
}

/* ================= 账号体系 ================= */
function getToken(){ try{ return localStorage.getItem("fs_token"); }catch(e){ return null; } }
function getUser(){ try{ return localStorage.getItem("fs_user"); }catch(e){ return null; } }
function setAuth(t,u){ try{ localStorage.setItem("fs_token",t); localStorage.setItem("fs_user",u); }catch(e){} }
function clearAuth(){ try{ localStorage.removeItem("fs_token"); localStorage.removeItem("fs_user"); }catch(e){} }
function authHeaders(){ const t=getToken(); return t? {"Authorization":"Bearer "+t} : {}; }

function showLoginModal(msg){
  if(document.getElementById("gate")) return;
  document.body.insertAdjacentHTML("beforeend", `
    <dialog id="gate" class="portal-login" aria-labelledby="auTitle">
      <div class="portal-login__layout">
        <div class="portal-login__backdrop" aria-hidden="true">
          <img src="assets/portal-login-city.png" alt="" fetchpriority="high">
        </div>
        <header class="portal-login__identity">
          <img class="portal-login__brand" src="assets/anju-construction-group.png" width="418" height="112" alt="安居集团">
          <div class="portal-login__introduction">
            <h1>可研报告工坊</h1>
            <p>AI 可研编制 · 财务测算 · 投资管理</p>
          </div>
        </header>
        <div class="portal-login__access">
          <div class="portal-login__card">
            <h2 id="auTitle" tabindex="-1" autofocus>账号登录</h2>
            <p id="auCaption" class="portal-login__caption">登录后进入可研报告工坊。</p>
            <div class="portal-login__modes" role="group" aria-label="账号操作">
              <button type="button" class="at-btn active" data-m="login" aria-pressed="true">登录</button>
              <button type="button" class="at-btn" data-m="register" aria-pressed="false">注册</button>
            </div>
            <p id="auMessage" class="portal-login__message" role="status" hidden></p>
            <form class="portal-login__form" method="post">
              <div class="portal-login__field">
                <label for="auName">用户名</label>
                <input id="auName" name="username" type="text" placeholder="2-20位中英文/数字" autocomplete="username" spellcheck="false">
              </div>
              <div class="portal-login__field">
                <label for="auPass">密码</label>
                <div class="portal-login__password">
                  <input id="auPass" name="password" type="password" placeholder="至少6位" autocomplete="current-password">
                  <button id="auTogglePass" type="button" aria-controls="auPass" aria-label="显示密码">显示</button>
                </div>
              </div>
              <div id="auInviteWrap" class="portal-login__field" hidden>
                <label for="auInvite">注册邀请码</label>
                <input id="auInvite" type="text" placeholder="向管理员索取" autocomplete="off">
              </div>
              <button class="portal-login__submit" id="auSubmit" type="submit"><span id="auSubmitLabel">登录</span><span class="portal-login__arrow" aria-hidden="true">→</span></button>
              <p id="auErr" class="portal-login__message portal-login__error" role="alert" hidden></p>
            </form>
          </div>
        </div>
      </div>
    </dialog>`);
  const gate = document.getElementById("gate");
  const message = document.getElementById("auMessage");
  if(msg){ message.textContent = msg; message.hidden = false; }

  const name = document.getElementById("auName");
  const password = document.getElementById("auPass");
  const toggle = document.getElementById("auTogglePass");
  const invite = document.getElementById("auInvite");
  const submitButton = document.getElementById("auSubmit");
  const submitLabel = document.getElementById("auSubmitLabel");
  const error = document.getElementById("auErr");
  const modes = gate.querySelectorAll(".at-btn");
  let mode = "login";

  const setPasswordVisible = visible => {
    password.type = visible ? "text" : "password";
    toggle.textContent = visible ? "隐藏" : "显示";
    toggle.setAttribute("aria-label", visible ? "隐藏密码" : "显示密码");
  };
  toggle.onclick = () => setPasswordVisible(password.type === "password");

  modes.forEach(button => {
    button.onclick = () => {
      if(submitButton.disabled || button.dataset.m === mode) return;
      mode = button.dataset.m;
      const registering = mode === "register";
      modes.forEach(item => {
        item.classList.toggle("active", item === button);
        item.setAttribute("aria-pressed", String(item === button));
      });
      document.getElementById("auTitle").textContent = registering ? "注册账号" : "账号登录";
      document.getElementById("auCaption").textContent = registering ? "使用管理员提供的邀请码注册。" : "登录后进入可研报告工坊。";
      document.getElementById("auInviteWrap").hidden = !registering;
      password.autocomplete = registering ? "new-password" : "current-password";
      setPasswordVisible(false);
      submitLabel.textContent = registering ? "注册" : "登录";
      error.hidden = true;
    };
  });

  gate.querySelector("form").onsubmit = async event => {
    event.preventDefault();
    if(submitButton.disabled) return;
    submitButton.disabled = true;
    submitLabel.textContent = "请稍候…";
    error.hidden = true;
    try{
      const resp = await fetch("/api/auth", {method:"POST", headers:{"Content-Type":"application/json"},
        body: JSON.stringify({action:mode,
          username: name.value.trim(),
          password: password.value,
          invite: mode==="register"? invite.value.trim() : undefined })});
      const data = await resp.json();
      if(data.ok){
        const reopenProjects=!!document.getElementById("projPanel");
        setAuth(data.token, data.username);
        const userLabel=document.querySelector("#userBar .ub-user");if(userLabel)userLabel.title=userLabel.textContent=data.username;
        gate.remove();
        await startApp({skipProjectPanel:reopenProjects});
        if(reopenProjects&&getToken())openProjectsPanel();
        return;
      }
      error.textContent = data.error || "操作失败";
    }catch(e){ error.textContent = "网络错误，请重试"; }
    error.hidden = false;
    submitButton.disabled = false;
    submitLabel.textContent = mode === "register" ? "注册" : "登录";
  };
  gate.addEventListener("cancel", event => event.preventDefault());
  if(typeof gate.showModal === "function") gate.showModal();
  else gate.setAttribute("open", "");
}
function requireLoginAgain(){
  clearAuth();
  showLoginModal("登录已过期，请重新登录。当前项目和本机草稿不会删除。");
}

/* ================= 云端项目库 ================= */
let currentProjectId = null;
let currentProjectUpdatedAt = null;
let currentProjectRole = 'OWNER';
let currentProjectReadOnlyData = null;
function projectCanEdit(){if(window.ResearchUI?.active())return ResearchUI.editable();if(typeof appMode!=='undefined'&&appMode==='aireport'&&window.ResearchUI?.legacyAbandoned?.())return false;return currentProjectRole==='OWNER'||currentProjectRole==='EDITOR';}
function applyProjectAccess(record){
  window.ResearchUI?.setLegacyRecord?.(record);
  currentProjectRole=['OWNER','EDITOR','VIEWER'].includes(record?.role)?record.role:'VIEWER';
  currentProjectReadOnlyData=currentProjectRole==='VIEWER'?JSON.parse(JSON.stringify(record.data||{})):null;
}
function renderProjectReadOnly(sheet){
  if(window.ResearchUI?.active())return ResearchUI.renderReadOnly(sheet);
  if(typeof appMode!=='undefined'&&appMode==='aireport'&&window.ResearchUI?.legacyAbandoned?.())return ResearchUI.renderLegacyReadOnly(sheet);
  const data=currentProjectReadOnlyData||{},escape=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  if(currentProjectRole!=='VIEWER'){
    sheet.innerHTML='<section><h2>项目访问核验</h2><p>'+({PENDING:'正在核验当前项目权限…',DENIED:'当前账号已无权访问此项目。原有本机草稿未删除。',UNAVAILABLE:'暂时无法核验项目权限，请连接本地服务后重试。原有本机草稿未删除。'}[currentProjectRole]||'项目权限尚未确认。')+'</p><button id="projectAccessRetry" class="btn">重新读取项目</button></section>';
    document.getElementById('projectAccessRetry').onclick=async()=>{if(await openProject(currentProjectId))renderSheet();};
    setSaveState('denied');return;
  }
  const versions=Array.isArray(data.workflow?.reportVersions)?data.workflow.reportVersions:[];
  sheet.innerHTML='<section><h2>'+escape(data.project?.name||'项目报告')+'</h2><p>查看者 · 只读。仅展示项目库已保存的内容，正式多人审批尚未启用。</p><button id="projectReadOnlyReload" class="btn">读取最新版本</button><select id="projectReadOnlyVersion"><option value="">当前工作稿</option>'+versions.map((v,i)=>'<option value="'+i+'">报告第'+escape(v.version||i+1)+'版 · '+escape(v.reason||'历史版本')+'</option>').join('')+'</select><div id="projectReadOnlyBody"></div></section>';
  const draw=items=>{
    const body=document.getElementById('projectReadOnlyBody');body.replaceChildren();
    for(const c of Array.isArray(items)?items:[]){
      const h=document.createElement('h2');h.textContent=c.name||c.title||'';body.append(h);
      for(const s of c.sections||[]){const title=document.createElement('h3'),text=document.createElement('div');title.textContent=s.t||s.title||'';text.style.whiteSpace='pre-wrap';
        text.textContent=s.editedHtml?new DOMParser().parseFromString(s.editedHtml,'text/html').body.textContent:s.content||'本节尚无已保存正文';body.append(title,text);}
    }
  };
  const deliveryButton=document.createElement('button');deliveryButton.className='btn';deliveryButton.textContent='验收与运行保障';
  deliveryButton.onclick=()=>globalThis.ReportDeliveryUI?.open();
  document.getElementById('projectReadOnlyBody').before(deliveryButton);
  const accessDescription=sheet.querySelector('section > p');if(accessDescription)accessDescription.textContent='查看者 · 只读。仅展示后台已保存的内容；被指定的独立复核人可进入验收与运行保障。';
  draw(data.chapters);
  document.getElementById('projectReadOnlyVersion').onchange=e=>{const v=versions[Number(e.target.value)];draw(e.target.value===''?data.chapters:v?.chapters||v?.snapshot?.chapters||[]);};
  document.getElementById('projectReadOnlyReload').onclick=async()=>{if(await openProject(currentProjectId))renderSheet();};
  setSaveState('readonly');
}
let cloudTimer = null;
let cloudFirstPendingAt = 0;
let cloudSaveInFlight = Promise.resolve();
let cloudPackedBaseline=null;
const cloudPackedHashes=new Map();
function rememberActiveProjectId(id){try{id?localStorage.setItem("fs_active_project_id",id):localStorage.removeItem("fs_active_project_id");}catch(e){}}
function recalledActiveProjectId(){try{return localStorage.getItem("fs_active_project_id")||null;}catch(e){return null;}}
function genProjectId(){
  try{ return crypto.randomUUID(); }catch(e){
    return "p-"+Date.now().toString(36)+"-"+Math.random().toString(36).slice(2,10);
  }
}
function scheduleCloudSave(){
  if(!getToken()||!projectCanEdit()) return;
  if(!cloudFirstPendingAt)cloudFirstPendingAt=Date.now();
  clearTimeout(cloudTimer);
  cloudTimer = setTimeout(()=>{cloudTimer=null;cloudSaveNow();}, Math.max(0,Math.min(1200,5000-(Date.now()-cloudFirstPendingAt))));
}
function cloudSaveNow(){
  if(window.ResearchUI?.active())return ResearchUI.save();
  if(!projectCanEdit()){setSaveState('readonly');return Promise.resolve(false);}
  if(!getToken())return Promise.resolve(false);
  clearTimeout(cloudTimer);cloudTimer=null;cloudFirstPendingAt=0;
  if(!currentProjectId){currentProjectId=genProjectId();rememberActiveProjectId(currentProjectId);}
  const draft=buildDraftData();
  const request={id:currentProjectId,name:project.name||"未命名项目",snapshot:typeof structuredClone==='function'?structuredClone(draft):JSON.parse(JSON.stringify(draft)),expectedUpdatedAt:currentProjectUpdatedAt};
  cloudSaveInFlight=cloudSaveInFlight.catch(()=>false).then(()=>cloudSaveSnapshot(request));
  return cloudSaveInFlight;
}
async function cloudSaveSnapshot(saveRequest){
  if(saveRequest.id===currentProjectId&&!projectCanEdit()){setSaveState('readonly');return false;}
  if(!getToken()) return;
  setSaveState("saving");
  try{
    const expected=saveRequest.id===currentProjectId?currentProjectUpdatedAt:saveRequest.expectedUpdatedAt;
    let wire={data:saveRequest.snapshot},packed=null;
    if(cloudPackedBaseline?.id===saveRequest.id&&cloudPackedBaseline.version===expected){
      const codec=await import('./research-state-codec.mjs');packed=await codec.packState(saveRequest.snapshot,cloudPackedHashes);
      wire={packed:{manifest:packed.manifest,objects:[...packed.objects].filter(([digest])=>!cloudPackedBaseline.ids.has(digest))}};
    }
    const resp = await fetch("/api/projects", {method:"POST",
      headers: Object.assign({"Content-Type":"application/json"}, authHeaders()),signal:AbortSignal.timeout(30000),
      body: JSON.stringify({id:saveRequest.id,name:saveRequest.name,...wire,expectedUpdatedAt:expected,legacyResearchEpoch:Number(saveRequest.snapshot?.workflow?.management?.legacyResearchEpoch)||0})});
    if(resp.status===401){ setSaveState("auth"); clearAuth(); showLoginModal("登录已过期，请重新登录。尚未保存时请勿刷新或关闭页面。"); return false; }
    const d = await resp.json();
    if(d.ok&&d.storageProtocol==='parts-v1'){
      packed=packed||await (await import('./research-state-codec.mjs')).packState(saveRequest.snapshot,cloudPackedHashes);
      cloudPackedBaseline={id:saveRequest.id,version:Number(d.updatedAt),ids:new Set(packed.objects.keys())};
    }
    if(resp.status===403){setSaveState('denied');return false;}
    if(resp.status===409&&d.conflict){setSaveState("conflict");return;}
    if(d.ok&&saveRequest.id===currentProjectId){currentProjectUpdatedAt=Number(d.updatedAt)||currentProjectUpdatedAt;
      if(typeof reportCloudPersistedRevision!=="undefined")reportCloudPersistedRevision=Math.max(reportCloudPersistedRevision,Number(saveRequest.snapshot.documentRevision)||0);
      if(typeof reportDraftStoreKey==='function'){
        const confirmedKey=reportDraftStoreKey();
        import('./report-cache-budget.mjs').then(m=>m.acknowledgeReportCache(confirmedKey,saveRequest.snapshot)).catch(()=>{});
      }
    }
    setSaveState(d.ok? "ok":"offline");
    if(!d.ok&&d.error){const el=document.getElementById("saveState");if(el)el.title+=" 原因："+d.error;}
    return !!d.ok;
  }catch(e){ setSaveState("offline"); }
  return false;
}
function flushCloudSave(){return cloudSaveNow();}
function setSaveState(st){
  const el = document.getElementById("saveState");
  if(!el) return;
  if(window.ResearchUI?.active()){
    const states={ok:['研究已保存','当前轮次已保存到研究库，不会覆盖正式项目。'],saving:['正在保存研究…','正在保存当前研究轮次。'],offline:['研究暂未同步 · 请重试保存','服务器尚未确认本次保存；本机备份状态请查看研究栏提示。'],auth:['登录已过期 · 研究暂未同步','请重新登录后重试保存。'],conflict:['研究有更新 · 请重新载入','未覆盖其他页面保存的研究。'],readonly:['研究只读','不会修改历史轮次。'],denied:['研究权限已变化','请重新载入检查权限。']};
    const state=states[st]||states.offline;
    el.textContent=state[0];el.title=state[1];el.dataset.state=st;
    el.style.color=['offline','auth','conflict','denied'].includes(st)?'var(--seal-red)':'';
    el.onclick=()=>window.ResearchUI.save();return;
  }
  const states={
    readonly:{text:'查看者 · 只读',title:'本页只展示项目库中的报告，不会保存或生成修改。'},
    denied:{text:'权限已变化 · 未同步修改',title:'项目编辑权限已被撤销。未覆盖项目库中的报告，请联系项目所有者。'},
    local:{text:"已保存到本机",title:"当前修改已经安全保存在此浏览器。"},
    saving:{text:"本机已保存 · 正在同步云端…",title:"本地草稿已保存，正在同步到项目库。"},
    ok:{text:"本机与云端均已保存",title:"当前修改已同时保存到本机和云端项目库。"},
    offline:{text:"已保存到本机 · 云端暂未同步",title:"当前内容不会丢失；网络或云端恢复后，下次编辑会自动再次同步。"},
    auth:{text:"已保存到本机 · 登录后可同步",title:"登录状态已过期，本地草稿仍然安全；重新登录后可继续同步。"},
    conflict:{text:"云端有更新 · 请重新载入",title:"其他页面保存了更新。为避免覆盖，请从“我的项目”重新载入。"}
  };
  const local=typeof reportLocalPersistedRevision==="undefined"||reportLocalPersistedRevision>=reportDocumentRevision;
  const remote=typeof reportCloudPersistedRevision!=="undefined"&&reportCloudPersistedRevision>=reportDocumentRevision;
  let state=states[st]||states.offline;
  if(!local&&st!=='readonly'&&st!=='denied'){
    if(remote)state={text:"已保存到项目库 · 本机空间不足",title:"当前报告已保存到项目数据库；刷新将从项目库恢复。"};
    else if(st==="saving")state={text:"正在保存，请勿刷新…",title:"正在写入本机大草稿或项目库，尚未确认保存完成。"};
    else state={text:"尚未保存成功 · 请勿刷新",title:"当前修改仍在页面中。请重试保存；不要重新载入旧项目或关闭页面。"};
  }
  el.textContent=state.text;
  el.title=state.title;
  el.dataset.state=st;
  el.style.color=(!local&&!remote&&st!=="saving")||st==="conflict"?"var(--seal-red)":st==="offline"||st==="auth"?"#9A6A16":"";
  el.onclick=()=>typeof persistReportDraft==="function"?persistReportDraft():flushCloudSave();
}

function mountUserBar(){
  if(document.getElementById("userBar")) return;
  const app=document.querySelector(".app");
  if(!app)return;
  app.insertAdjacentHTML("beforebegin",
    '<header id="userBar" class="user-bar"><img class="site-brand" src="/assets/anju-construction-group.png" alt="安居集团" width="418" height="112">'
    +'<nav class="ub-modules" aria-label="业务导航"><button type="button" id="ubProjects">投资管理</button><button type="button" id="ubAiReport">AI可研</button><button type="button" id="ubDatabaseCenter">数据库中心</button></nav>'
    +'<span class="ub-user"></span>'
    +'<span id="saveState" class="ub-save"></span>'
    +'<span class="ub-acts">'
    +'<button class="ub-btn" id="ubNew">新增可研</button>'
    +'<button class="ub-btn" id="ubLogout">退出</button>'
    +'<button class="ub-btn" id="ubMapMode" type="button">地图模式</button>'
    +'</span></header>');
  document.getElementById("ubLogout").onclick = ()=>{ if(window.DatabaseCenterNavigation?.canLeave()===false)return; clearAuth(); location.reload(); };
  document.getElementById("ubNew").onclick = ()=>{
    if(window.DatabaseCenterNavigation?.canLeave()===false)return;
    if(!window.ResearchUI){alert('可研入口尚未加载，请刷新后重试。');return;}
    window.ResearchUI.create().catch(e=>alert(e.message));
  };
  const userLabel=document.querySelector('#userBar .ub-user');
  userLabel.title=userLabel.textContent=getUser() || '';
  document.getElementById("ubProjects").onclick = () => openProjectsPanel();
  document.getElementById("ubAiReport").onclick = openAiReportModulePage;
  document.getElementById("ubDatabaseCenter").onclick = () => window.DatabaseCenterNavigation.open();
  document.getElementById("ubMapMode").onclick = () => openProjectCityMap();
}
async function authPreserveCurrentDraft(){
  if(typeof window!=='undefined'&&window.ResearchUI?.active()){try{return (await window.ResearchUI.flush())===true;}catch(e){return false;}}
  if(!projectCanEdit())return true;
  if(cloudTimer)return (await flushCloudSave())===true;
  const settled=await cloudSaveInFlight.catch(()=>false);
  if(typeof reportHasUnsavedChanges==='function'&&reportHasUnsavedChanges()||typeof reportDocumentRevision!=='undefined'&&reportDocumentRevision>0&&reportDocumentRevision>reportCloudPersistedRevision)return (await flushCloudSave())===true;
  return settled!==false;
}
async function newProject(discardDeleted=false){
  if(window.ResearchUI?.active())return ResearchUI.create();
  if(!discardDeleted&&!(await authPreserveCurrentDraft())){alert('保存未成功，未新建项目；请先重试保存。');return false;}
  currentProjectRole='OWNER';currentProjectReadOnlyData=null;
  if(typeof airSwitchProjectSession==="function")airSwitchProjectSession();
  currentProjectId = null; currentProjectUpdatedAt=null; domainKey = null; chapters = []; signed = false;
  if(typeof reportDocumentRevision!=="undefined")reportDocumentRevision=0;
  if(typeof reportLocalPersistedRevision!=="undefined"){reportLocalPersistedRevision=-1;reportCloudPersistedRevision=-1;}
  rememberActiveProjectId(null);
  calcParams = null; calcResult = null; docNo = null;
  projectWorkflow = window.ProjectWorkflow ? window.ProjectWorkflow.ensureState({}) : {calcSnapshots:[],reportVersions:[]};
  Object.keys(project).forEach(k=>project[k]="");
  kbEntries = [];
  currentStep = 0; clearDraft();
  renderTOC(); renderSheet();
}
async function openProjectsPanel(options={}){
  if(window.ProjectManager)return window.ProjectManager.open({
    userId:getUser()||'',
    initialProjectId:typeof options?.initialProjectId==='string'?options.initialProjectId:undefined,
    onReturn:typeof options?.onReturn==='function'?options.onReturn:undefined,
    preserveDraft:authPreserveCurrentDraft,
    headers:authHeaders,onAuthExpired:requireLoginAgain,currentId:()=>currentProjectId,genId:genProjectId,openProject,openAiReport:openAiReportProject,newProject,
    updateCurrentMeta:(meta,updatedAt)=>{currentProjectUpdatedAt=Number(updatedAt)||currentProjectUpdatedAt;projectWorkflow=window.ProjectWorkflow?ProjectWorkflow.ensureState(projectWorkflow):projectWorkflow;projectWorkflow.management=Object.assign(projectWorkflow.management||{},meta||{});saveDraft();}
  });
  const old = document.getElementById("projPanel"); if(old) old.remove();
  document.body.insertAdjacentHTML("beforeend",
    '<div id="projPanel" class="proj-overlay"><div class="proj-panel">'
    +'<div class="pp-head">我的项目<button class="pp-close" id="ppClose">×</button></div>'
    +'<div class="pp-list" id="ppList">加载中…</div></div></div>');
  document.getElementById("ppClose").onclick = ()=>document.getElementById("projPanel").remove();
  document.getElementById("projPanel").onclick = e=>{ if(e.target.id==="projPanel") e.target.remove(); };
  try{
    const resp = await fetch("/api/projects", {headers: authHeaders()});
    if(resp.status===401){ document.getElementById("projPanel").remove(); clearAuth(); showLoginModal("登录已过期，请重新登录"); return; }
    const d = await resp.json();
    const list = d.list||[];
    const el = document.getElementById("ppList");
    if(!list.length){ el.innerHTML = '<div class="pp-empty">还没有云端项目。开始编辑后会自动保存到这里。</div>'; return; }
    el.innerHTML = list.map(p=>{
      const t = new Date(p.updated_at);
      const when = t.toLocaleDateString("zh-CN")+" "+String(t.getHours()).padStart(2,"0")+":"+String(t.getMinutes()).padStart(2,"0");
      return '<div class="pp-row"><div class="pp-info"><div class="pp-name">'+escapeHtml(p.name||"未命名项目")+'</div><div class="pp-time">'+when+'</div></div>'
        +'<div class="pp-ops"><button class="ub-btn" data-open="'+p.id+'">打开</button><button class="ub-btn pp-del" data-del="'+p.id+'">删除</button></div></div>';
    }).join("");
    el.querySelectorAll("[data-open]").forEach(b=>{ b.onclick = ()=>openProject(b.dataset.open); });
    el.querySelectorAll("[data-del]").forEach(b=>{
      b.onclick = async ()=>{
        if(!confirm("确定删除该项目？此操作不可恢复。")) return;
        await fetch("/api/projects?id="+encodeURIComponent(b.dataset.del), {method:"DELETE", headers:authHeaders()});
        openProjectsPanel();
      };
    });
  }catch(e){ document.getElementById("ppList").textContent = "加载失败，请重试"; }
}
async function openProject(id,options={}){
  if(window.ResearchUI?.active())return ResearchUI.leaveForProject(id);
  try{
    if(!(await authPreserveCurrentDraft())){if(!getToken()){requireLoginAgain();return false;}alert('保存未成功，未切换项目；请先重试保存。');return false;}
    const resp = await fetch("/api/projects?id="+encodeURIComponent(id), {headers:authHeaders()});
    const d = await resp.json();
    if(resp.status===401){requireLoginAgain();return false;}
    if(!d.ok){ alert(d.error||"打开失败"); return false; }
    if(id!==currentProjectId&&typeof airSwitchProjectSession==="function")airSwitchProjectSession();
    currentProjectId = id;
    applyProjectAccess(d.project);
    currentProjectUpdatedAt=Number(d.project.updated_at)||null;
    if(typeof reportDocumentRevision!=="undefined")reportDocumentRevision=0;
    rememberActiveProjectId(id);
    const panel = document.getElementById("projPanel"); if(panel) panel.remove();
    const bar = document.getElementById("draftBar"); if(bar) bar.remove();
    const local=projectCanEdit()?await loadDurableDraft():null,selected=projectCanEdit()&&window.ProjectWorkflow?.selectProjectDraft?ProjectWorkflow.selectProjectDraft(d.project.data,local,id):d.project.data;
    restoreDraft(selected,{deferRender:!!options.deferRender});
    if(!String(project.name||"").trim()&&d.project.name)project.name=d.project.name;
    return d.project;
  }catch(e){ alert("打开失败，请重试"); return false; }
}
async function openAiReportProject(id,entryOptions){
  if(window.ResearchUI?.active())return ResearchUI.leaveForProject(id,{hash:'#aireport'});
  const opened=await openProject(id,{deferRender:true});if(!opened)return false;
  if(typeof airSetProjectEntryContext==="function")airSetProjectEntryContext(Object.assign({},opened.data&&opened.data.project||{},{name:opened.name||opened.data?.project?.name||"",explicitAiEntry:true},entryOptions||{}));
  appMode="aireport";
  try{history.replaceState(null,"",location.pathname+location.search+"#aireport");}catch(_){}
  if(window.UiRouteState)window.UiRouteState.write();
  renderTOC();renderSheet();
  return true;
}

async function startApp(options={}){
  if(window.ResearchUI&&await ResearchUI.bootstrap())return;
  if(!currentProjectId) currentProjectId=recalledActiveProjectId();
  if(currentProjectId){currentProjectRole='PENDING';currentProjectReadOnlyData=null;}
  mountUserBar();
  renderTOC(); renderSheet();
  await Promise.all([fetchOutlines(), fetchCalcConfig()]);
  if(currentProjectId){
    try{
      const pr=await fetch("/api/projects?id="+encodeURIComponent(currentProjectId),{headers:authHeaders()});
      const pd=await pr.json();if(pr.status===401){requireLoginAgain();return;}if(pd.ok&&pd.project&&pd.project.data){applyProjectAccess(pd.project);currentProjectUpdatedAt=Number(pd.project.updated_at)||null;const resumeMode=appMode,resumeOffice=typeof officeView!=="undefined"?officeView:"chat",local=projectCanEdit()?await loadDurableDraft():null,selected=projectCanEdit()&&window.ProjectWorkflow?.selectProjectDraft?ProjectWorkflow.selectProjectDraft(pd.project.data,local,currentProjectId):pd.project.data;restoreDraft(selected,{openHome:true});if(window.UiRouteState){appMode=resumeMode;if(typeof officeView!=="undefined")officeView=resumeOffice;renderTOC();renderSheet();}}
      else{currentProjectRole='DENIED';currentProjectReadOnlyData=null;currentProjectUpdatedAt=null;}
    }catch(e){ currentProjectRole='UNAVAILABLE';currentProjectReadOnlyData=null; }
  }
  renderTOC(); renderSheet();
  const d = await loadDurableDraft();
  if(d && d.ts && !currentProjectId && (d.project&&d.project.name || (d.chapters||[]).some(c=>c.sections.some(s=>s.content)))){
    const bar = document.getElementById("draftBar");
    if(!bar){
      document.querySelector(".sheet-wrap").insertAdjacentHTML("afterbegin", draftBarHtml(d));
      document.getElementById("draftRestore").onclick = ()=>{ document.getElementById("draftBar").remove(); restoreDraft(d); };
      document.getElementById("draftDiscard").onclick = ()=>{ clearDraft(); document.getElementById("draftBar").remove(); };
    }
  }
  const projectRoute=window.UiRouteState&&window.UiRouteState.projectRoute&&window.UiRouteState.projectRoute();
  if(projectRoute&&!options.skipProjectPanel)setTimeout(()=>openProjectsPanel(),60);
}
function checkLogin(){
  if(getToken()){ startApp(); }
  else{ renderTOC(); renderSheet(); showLoginModal(); }
}

// Browser Back/Forward can reopen a workspace route after returning to AI/home.
window.addEventListener?.("popstate",()=>{
  if(window.UiRouteState?.projectRoute()&&!document.getElementById("projPanel")&&getToken())openProjectsPanel();
});
