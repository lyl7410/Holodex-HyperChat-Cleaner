'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');
const source=fs.readFileSync('userscripts/holodex-touch-controls.user.js','utf8');
function section(start,end){return source.slice(source.indexOf(start),source.indexOf(end,source.indexOf(start)));}
const stateHelpers=section('  function resolvePlaybackState(', '  function youtubeWatchLiveState(');
const policy=section('  let mouseInputSeen=false;',"  const DESKTOP_TAG=");
function statusPanel(){
  const badge={dataset:{}},metric={dataset:{}},value={},label={},time={};
  const elements={'[data-hmtc-media-kind]':badge,'[data-hmtc-latency-metric]':metric,
    '[data-hmtc-latency-value]':value,'[data-hmtc-latency-label]':label,'[data-hmtc-time-label]':time};
  return {badge,metric,value,label,time,panel:{querySelector:q=>elements[q]||null}};
}
function mediaEnv(coarse,fine){
  const media=new Map();
  for(const [query,matches] of [['(pointer:coarse)',coarse],['(any-pointer:fine)',fine]])
    media.set(query,{matches,addEventListener(type,fn){this.change=fn;}});
  return {media,matchMedia:q=>media.get(q),document:{addEventListener(){},dispatchEvent(){},documentElement:{classList:{add(){}}}},Event};
}
test('desktop, touch laptop and hybrid mouse never enable broad overlays; pure touch does',()=>{
  for(const [coarse,fine,want] of [[false,true,false],[true,true,false],[true,false,true],[false,false,false]]){
    const ctx=vm.createContext({...mediaEnv(coarse,fine),navigator:{maxTouchPoints:10}});
    vm.runInContext(policy,ctx);
    assert.equal(vm.runInContext('touchZonesAllowed()',ctx),want);
  }
});
test('input changes and legacy MediaQueryList listeners refresh policy',()=>{
  const env=mediaEnv(true,false),ctx=vm.createContext(env);let calls=0;
  vm.runInContext(policy,ctx);ctx.refresh=()=>calls++;
  vm.runInContext('watchTouchZonePolicy(refresh)',ctx);
  env.media.get('(any-pointer:fine)').matches=true;
  env.media.get('(any-pointer:fine)').change();
  assert.equal(calls,1);assert.equal(vm.runInContext('touchZonesAllowed()',ctx),false);
  for(const item of env.media.values()){delete item.addEventListener;item.addListener=fn=>{item.change=fn;};}
  vm.runInContext('watchTouchZonePolicy(refresh)',ctx);
  env.media.get('(pointer:coarse)').change();assert.equal(calls,2);
});
test('mobile edge zones stop above the native bottom bar so fullscreen stays tappable',()=>{
  const ctx=vm.createContext({innerWidth:390,innerHeight:844,
    document:{documentElement:{clientWidth:390,clientHeight:844}}});
  vm.runInContext(section('    function placeEdge(','    function refresh(){'),ctx);
  const make=()=>({style:{}}),num=v=>parseFloat(v);
  // 16:9 phone player; the native bottom bar measures 49px tall.
  const rect={left:0,top:100,right:390,bottom:319.75,width:390,height:219.75};
  for(const side of ['left','right']){
    const el=make();ctx.placeEdge(el,rect,side,49);
    assert.equal(el.style.display,'block');
    assert.ok(num(el.style.top)+num(el.style.height)<=rect.bottom-49+0.5,
      side+' zone must end above the native control bar');
    assert.ok(num(el.style.height)>=24);
  }
  // Bar auto-hidden or unmeasurable: a touch-sized minimum guard remains.
  const right=make();ctx.placeEdge(right,rect,'right',0);
  assert.ok(num(right.style.top)+num(right.style.height)<=rect.bottom-44+0.5);
  // Mobile YouTube layout: fullscreen button sits above the seek bar (~72px from bottom).
  const mobileRight=make();ctx.placeEdge(mobileRight,rect,'right',0,80);
  assert.ok(num(mobileRight.style.top)+num(mobileRight.style.height)<=rect.bottom-80+0.5,
    'mobile layout fallback must clear fullscreen button above the seek bar');
  // Tall fullscreen players keep the original 78% gesture height.
  const tall={left:0,top:0,right:844,bottom:600,width:844,height:600};
  const full=make();ctx.placeEdge(full,tall,'right',56);
  assert.equal(num(full.style.height),600*.78);
  // Degenerate tiny players hide the zone instead of covering controls.
  const tiny={left:0,top:0,right:390,bottom:65,width:390,height:65};
  const small=make();ctx.placeEdge(small,tiny,'right',49);
  assert.equal(small.style.display,'none');
});
test('PC initialization registers statistics; selection opens the correct video without an overlay',()=>{
  const menus=new Map(),opened=[],rows=[{videoId:'abcdefghijk',layoutId:1,title:'A'}];
  let removed=0,policyChange;
  const noop=()=>{};
  const ctx=vm.createContext({
    document:{body:{},documentElement:{classList:{toggle:noop}},addEventListener:noop,
      querySelectorAll:()=>[{remove(){removed++;}}]},window:{addEventListener:noop},
    location:{href:'https://holodex.net/multiview'},backdrop:{hidden:false},sheet:{hidden:false},
    GM_registerMenuCommand:(name,fn)=>menus.set(name,fn),
    watchTouchZonePolicy:fn=>{policyChange=fn;},touchZonesAllowed:()=>false,
    cycleHudMode:noop,chooseHudPosition:noop,chooseHudSize:noop,pollCornerHuds:noop,clearHudCells:noop,openSettings:noop,
    manualAutoPlay:noop,diagnoseAutoPlay:noop,makeSheet:noop,installDesktopDismiss:noop,
    installMultiviewFullscreenButton:noop,syncMultiviewFullscreenButton:noop,
    toggleMultiviewFullscreen:noop,
    get:(_k,d)=>d,DEBUG_KEY:'debug',
    installBridge:noop,isMulti:()=>true,setInterval:noop,refresh:noop,
    rowMap:new Map(rows.map(r=>[r.layoutId+':'+r.videoId,r])),
    openSheet:r=>opened.push(r),alert:noop,prompt:()=> '2'
  });
  vm.runInContext(section('  function init(){',"  if(document.readyState==='loading')")+'\ninit();',ctx);
  const select=menus.get('选择视频查看统计（PC／触屏）');assert.equal(typeof select,'function');
  select();assert.equal(opened[0],rows[0]);
  const second={videoId:'zyxwvutsrqp',layoutId:2,title:'B'};ctx.rowMap.set('2:'+second.videoId,second);
  select();assert.equal(opened[1],second);
  ctx.prompt=()=>null;select();assert.equal(opened.length,2);
  ctx.prompt=()=> '999';select();assert.equal(opened.length,2);
  ctx.rowMap.clear();select();assert.equal(opened.length,2);
  policyChange();assert.equal(removed,1);assert.equal(ctx.backdrop.hidden,true);
});
test('v0.6.45 no longer mutates Vue toolbar or covers native video controls',async()=>{
  const listeners=new Map(),ui={textContent:'',attrs:{},
    setAttribute(k,v){this.attrs[k]=v;}};
  let uiLookupCount=0,created=0,appended=0;
  const doc={
    documentElement:{requestFullscreen(){
      doc.fullscreenElement=doc.documentElement;
      listeners.get('doc:fullscreenchange')?.();return Promise.resolve();
    }},
    fullscreenElement:null,
    querySelector:sel=>{uiLookupCount++;return sel.includes('landscapeFullscreen')?ui:null;},
    createElement(){created++;throw Error('Unexpected DOM insertion');},
    body:{appendChild(){appended++;throw Error('Unexpected overlay');}},
    addEventListener:(name,cb)=>listeners.set('doc:'+name,cb),
    exitFullscreen(){doc.fullscreenElement=null;listeners.get('doc:fullscreenchange')?.();return Promise.resolve();}
  };
  const ctx=vm.createContext({document:doc,
    window:{addEventListener:(name,cb)=>listeners.set('win:'+name,cb),matchMedia:()=>({matches:false})},
    navigator:{userAgent:'Mozilla/5.0 (Linux; Android 17)'},location:{pathname:'/multiview/'},
    get:(_key,def)=>def,set(){},innerWidth:713,innerHeight:1536,
    console:{warn(){}},alert(){}});
  vm.runInContext(section("  const isMulti=()=>","  const token="),ctx);
  ctx.installMultiviewFullscreenButton();
  assert.equal(created,0);
  assert.equal(appended,0);
  ctx.toggleMultiviewFullscreen();await new Promise(setImmediate);
  assert.equal(doc.fullscreenElement,doc.documentElement);
  assert.equal(ui.textContent,'退出网页全屏');
  ctx.toggleMultiviewFullscreen();await new Promise(setImmediate);
  assert.equal(doc.fullscreenElement,null);
  assert.equal(ui.textContent,'进入网页全屏');
  ctx.installMultiviewFullscreenButton();
  assert.equal(created,0,'repeated init must not mutate page layout');
  assert.ok(uiLookupCount>0);
  assert.ok(source.includes("GM_registerMenuCommand('手动进入／退出 Holodex 全屏',toggleMultiviewFullscreen)"));
  assert.ok(source.includes('data-action="landscapeFullscreen"'));
  assert.ok(!source.includes('toolbar.appendChild(button)'));
  assert.ok(!source.includes('function multiviewToolbar()'));
  assert.ok(!source.includes('#hmtc-multiview-fullscreen{'));
});
test('v0.6.45 keeps stats touch zones away from native player top/bottom controls',()=>{
  assert.match(source, /top:max\(64px,20%\);bottom:max\(54px,18%\);height:auto;width:36%/);
  // 300px player: the first 64px and last 54px cannot open stats
  // through the transparent edge zones. This is a CSS-boundary check.
  const height=300,top=Math.max(64,.2*height),bottom=Math.max(54,.18*height);
  assert.equal(top,64);
  assert.equal(bottom,54);
  assert.ok(30<top&&height-30>height-bottom);
  assert.match(source,/zone\.addEventListener\('touchend',event=>/);
  assert.match(source,/function appendStaticPanelMarkup\(root,markup\)/);
  assert.match(source,/GM_registerMenuCommand\('多视图：全部直播追到最新'/);
});
test('fullscreen never treats arbitrary background/video/control taps as activation',()=>{
  assert.doesNotMatch(source,/addEventListener\('pointerup',onFullscreen/);
  assert.doesNotMatch(source,/onFullscreenAutoGesture/);
  assert.match(source,/addEventListener\('click',onNativeFullscreenClick,\{capture:true\}\)/);
});
test('live-edge seeking only uses seekable end and rejects archived streams',async()=>{
  const id='abcdefghijk',video={currentTime:12,seekable:{length:1,start:()=>0,end:()=>7200}};
  const player={getVideoData:()=>({video_id:id}),
    querySelector:selector=>selector.startsWith('video')?video:null,
    seekTo(t){video.currentTime=t;this.requested=t;}};
  const ctx=vm.createContext({COMMON_RATES:[1,1.25,1.5,1.75,2],setTimeout,
    resolvePlaybackState:(state,hint)=>({live:state.live??(hint==='live'?true:null)}),
    youtubeWatchLiveState:()=>({live:true})});
  vm.runInContext(section('  function youtubePlaybackTools(', '  // Restore the SAME measurement strategy'),ctx);
  const tools=ctx.youtubePlaybackTools({defaultView:{},querySelector:()=>null},()=>player);
  const result=await tools.goLive('live',id);
  assert.equal(result.confirmed,true);
  assert.equal(player.requested,7198.5);
  assert.equal(video.currentTime,7198.5);
  ctx.youtubeWatchLiveState=()=>({live:false});
  await assert.rejects(tools.goLive('past',id),/录像/);
  assert.equal(player.requested,7198.5,'VOD must not be sought');
  ctx.youtubeWatchLiveState=()=>({live:true});
  await assert.rejects(tools.goLive('live','zzzzzzzzzzz'),/切换视频/);
  assert.match(source,/message\.action==='goLive'/);
  assert.match(source,/'qualityOptions','selectQuality','goLive'\]\.includes\(action\)/);
});
test('live seek without a seekable range uses YouTube LIVE button or reports unsupported',async()=>{
  const id='abcdefghijk',video={currentTime:40,seekable:{length:0}};
  let clicks=0;
  const player={getVideoData:()=>({video_id:id}),querySelector:selector=>
    selector.startsWith('video')?video:{click(){clicks++;}}};
  const ctx=vm.createContext({COMMON_RATES:[1,1.25,1.5,1.75,2],setTimeout,
    resolvePlaybackState:()=>({live:true}),youtubeWatchLiveState:()=>({live:true})});
  vm.runInContext(section('  function youtubePlaybackTools(', '  // Restore the SAME measurement strategy'),ctx);
  const tools=ctx.youtubePlaybackTools({defaultView:{},querySelector:()=>null},()=>player);
  let result=await tools.goLive('live',id);
  assert.equal(result.requested,true);
  assert.equal(result.confirmed,false);
  assert.equal(clicks,1);
  player.querySelector=selector=>selector.startsWith('video')?video:null;
  await assert.rejects(tools.goLive('live',id),/没有可定位/);
  assert.match(source,/data-action="goLive"/);
  assert.match(source,/GM_registerMenuCommand\('多视图：全部直播追到最新'/);
});
test('actual zone handlers pass idle right-click and desktop mouse through, retaining touch tap/hold',()=>{
  const zones=[];let opened=0,allowed=true;
  const frame={querySelector:()=>null,appendChild:z=>zones.push(z),getBoundingClientRect:()=>({height:300})};
  const row={layoutId:1,videoId:'abcdefghijk',volume:50};
  const ctx=vm.createContext({document:{createElement:()=>({dataset:{},handlers:{},
    setAttribute(){},addEventListener(t,f){this.handlers[t]=f;},isConnected:true})},
    rowMap:new Map([['1:abcdefghijk',row]]),allowsHold:()=>true,allowsTap:()=>true,
    touchZonesAllowed:()=>allowed,openSheet:()=>opened++,getSensitivity:()=>1,
    setTimeout:()=>123,clearTimeout(){},Date});
  vm.runInContext(section('  function attachEdges(root,row){','  let backdrop=null;'),ctx);
  ctx.root={querySelector:()=>frame};ctx.row=row;vm.runInContext('attachEdges(root,row)',ctx);
  const left=zones[0];
  function event(extra={}){return {preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};}
  let e=event();left.handlers.contextmenu(e);assert.equal(e.prevented,undefined);
  allowed=false;e=event({button:0});left.handlers.click(e);assert.equal(e.prevented,undefined);assert.equal(opened,0);
  allowed=true;e=event({button:0});left.handlers.click(e);assert.equal(opened,1);
  left.handlers.touchstart(event({touches:[{identifier:1,clientX:10,clientY:10}]}));
  e=event();left.handlers.contextmenu(e);assert.equal(e.prevented,true);
  left.handlers.touchcancel();e=event();left.handlers.contextmenu(e);assert.equal(e.prevented,undefined);
});
test('both overlay classes get immediate desktop CSS hit-test protection',()=>{
  assert.match(source,/@media \(pointer:fine\),\(pointer:none\),\(any-pointer:fine\)/);
  assert.match(source,/\.hmtc-edge,\.hmtc-yt-edge,#hmtc-backdrop,#hmtc-yt-backdrop\{/);
  assert.doesNotMatch(source,/maxTouchPoints>0/);
});

test('actual mouse entry overrides incorrect coarse reports without cancelling input',()=>{
  const env=mediaEnv(true,false),listeners=new Map(),classes=new Set();let changes=0;
  env.document={addEventListener:(name,fn)=>listeners.set(name,fn),
    dispatchEvent:e=>listeners.get(e.type)?.(e),documentElement:{classList:{add:c=>classes.add(c)}}};
  const ctx=vm.createContext(env);vm.runInContext(policy,ctx);
  ctx.refresh=()=>changes++;vm.runInContext('watchTouchZonePolicy(refresh)',ctx);
  listeners.get('pointerover')({pointerType:'touch'});
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),true);
  listeners.get('pointerover')({pointerType:'mouse',preventDefault(){assert.fail('mouse must pass through');}});
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),false);
  assert.ok(classes.has('hmtc-mouse-input'));assert.equal(changes,1);
  listeners.get('pointerdown')({pointerType:'mouse'});assert.equal(changes,1);
});
test('mobile UA and m.youtube.com keep touch zones enabled despite fine-pointer or synthetic hover',()=>{
  const env=mediaEnv(false,true),listeners=new Map(),classes=new Set();let changes=0;
  env.navigator={userAgent:'Mozilla/5.0 (Linux; Android 14) Vivaldi/6.8 Mobile Safari/537.36'};
  env.location={hostname:'m.youtube.com'};
  env.document={addEventListener:(name,fn)=>listeners.set(name,fn),
    dispatchEvent:e=>listeners.get(e.type)?.(e),
    documentElement:{classList:{add:c=>classes.add(c),remove:c=>classes.delete(c)}}};
  const ctx=vm.createContext(env);vm.runInContext(policy,ctx);
  ctx.refresh=()=>changes++;vm.runInContext('watchTouchZonePolicy(refresh)',ctx);
  assert.ok(classes.has('hmtc-mobile-touch'));
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),true);
  listeners.get('pointerover')({type:'pointerover',pointerType:'mouse'});
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),true);
  assert.equal(classes.has('hmtc-mouse-input'),false);
  listeners.get('pointerdown')({type:'pointerdown',pointerType:'mouse'});
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),false);
  assert.equal(classes.has('hmtc-mouse-input'),true);
  listeners.get('pointerdown')({type:'pointerdown',pointerType:'touch'});
  assert.equal(vm.runInContext('touchZonesAllowed()',ctx),true);
  assert.equal(classes.has('hmtc-mouse-input'),false);
  assert.ok(changes>=2);
  assert.match(source,/html\.hmtc-mobile-touch:not\(\.hmtc-mouse-input\) \.hmtc-yt-edge:not\(\[hidden\]\):not\(\[data-hmtc-hidden="1"\]\)/);
});
test('v0.6.41 removes legacy Holodex diagnostics but preserves autoplay troubleshooting',()=>{
  assert.doesNotMatch(source,/GM_registerMenuCommand\('诊断视频类型／时长／延迟'/);
  assert.doesNotMatch(source,/GM_registerMenuCommand\('诊断多视图右键面板'/);
  assert.match(source,/GM_registerMenuCommand\('诊断多视图自动播放状态',diagnoseAutoPlay\)/);
  assert.match(source,/GM_registerMenuCommand\('选择视频查看统计（PC／触屏）'/);
  assert.match(source,/GM_registerMenuCommand\('播放信息：调整显示大小',chooseHudSize\)/);
  assert.match(source,/window\.addEventListener\('contextmenu',handleWatchRightClick,\{capture:true\}\)/);
});
test('v0.6.40 removes obsolete debug menus without disabling live controls',()=>{
  for(const name of [
    'YouTube：画质接口诊断','YouTube：连接速度诊断',
    'YouTube：显示／隐藏手势区（调试）','显示/隐藏边缘触控区域（调试）'
  ])assert.ok(!source.includes(name),'obsolete menu: '+name);
  assert.ok(!source.includes('hmtc-yt-debug'));
  assert.ok(!source.includes('hmtc-debug'));
  for(const name of [
    'YouTube：打开快捷控制面板','YouTube：启用／禁用透明触控区',
    '播放信息：调整显示大小','诊断多视图自动播放状态'
  ])assert.ok(source.includes(name),'required control: '+name);
  assert.ok(source.includes('function appendStaticPanelMarkup(root,markup)'));
  assert.ok(source.includes("window.addEventListener('contextmenu',handleWatchRightClick,{capture:true})"));
});
test('YouTube Trusted Types: static panels render with innerHTML prohibited',()=>{
  // Simulate a YouTube CSP that throws on every innerHTML assignment.
  assert.doesNotMatch(source,/\.innerHTML\s*=/);
  const create=tag=>({tagName:tag.toUpperCase(),children:[],attrs:{},
    setAttribute(k,v){this.attrs[k]=v;},
    appendChild(el){this.children.push(el);},
    set innerHTML(value){throw new TypeError('TrustedHTML required');}});
  const ctx=vm.createContext({document:{createElement:create,createTextNode:t=>({text:t})}});
  vm.runInContext(section('  function appendStaticPanelMarkup(root,markup){','  const DESKTOP_TAG='),ctx);
  const cases=[
    ['appendStaticPanelMarkup(sheet,[','youtube'],
    ['appendStaticPanelMarkup(sheet,[','holodex'],
    ['appendStaticPanelMarkup(settings,[','settings']
  ];
  let cursor=0;
  const walked=node=>[node,...(node.children||[]).flatMap(walked)];
  for(const [prefix,name] of cases){
    const start=source.indexOf(prefix,cursor);
    assert.ok(start>=0,'missing '+name+' static template');
    const close=source.indexOf("].join(''));",start);
    assert.ok(close>start,'unterminated '+name+' template');
    const expression='['+source.slice(start+prefix.length,close)+"].join('')";
    const markup=vm.runInNewContext(expression);
    const root=create('section');
    assert.doesNotThrow(()=>ctx.appendStaticPanelMarkup(root,markup),name);
    assert.ok(walked(root).length>40,name+' hierarchy missing');
    if(name==='youtube'){
      for(const key of ['time','resolution','speed','buffer','slider','hudSize'])
        assert.ok(walked(root).some(el=>el.attrs?.['data-id']===key),'YouTube '+key);
    }
    if(name==='holodex')assert.ok(walked(root).some(el=>el.attrs?.['data-field']==='speed'));
    if(name==='settings')assert.ok(walked(root).some(el=>el.attrs?.['data-control']==='autoEnabled'));
    cursor=close+11;
  }
  const toastPrefix='appendStaticPanelMarkup(volumeToast,';
  const a=source.indexOf(toastPrefix);const b=source.indexOf(');',a);
  assert.ok(a>=0&&b>a);
  const toast=vm.runInNewContext(source.slice(a+toastPrefix.length,b));
  const toastRoot=create('div');
  assert.doesNotThrow(()=>ctx.appendStaticPanelMarkup(toastRoot,toast));
  assert.ok(walked(toastRoot).some(el=>el.attrs?.class==='hmtc-toast-number'));
  assert.throws(()=>ctx.appendStaticPanelMarkup(create('div'),'<div onclick="evil()">x</div>'),
    /Unsafe static panel attribute/);
});

test('YouTube panel opens with no full-screen mouse blocker and closes cleanly',()=>{
  for(const touch of [false,true]){
    const ctx=vm.createContext({supported:()=>true,p:()=>({}),makePanel(){},
    sheet:{hidden:true,querySelector:()=>({})},hudPosition:()=> 'top-left',hudSize:()=>100,backdrop:{hidden:true},touchZonesAllowed:()=>touch,desktopMountAllowed:()=>true,desktopVideoAnchor:()=>null,presentPanel(){},
      bandwidth:{start(){},stop(){}},hudWantsSpeed:()=>false,
      refreshSheet(){},refreshQualityChoices(){}});
    const yt=source.slice(0,source.indexOf('  // Run a minimal, read-only stats bridge'));
    const start=yt.indexOf('    function open(anchor){');const end=yt.indexOf('    function toastVolume',start);
    vm.runInContext(yt.slice(start,end)+section('    function close(){','    let qualitySwitching=false;'),ctx);
    vm.runInContext('open()',ctx);assert.equal(ctx.sheet.hidden,false);
    assert.equal(ctx.backdrop.hidden,!touch);
    vm.runInContext('close()',ctx);assert.equal(ctx.sheet.hidden,true);assert.equal(ctx.backdrop.hidden,true);
  }
});
test('YouTube panel stays centered in landscape and all desktop backdrops are excluded from hit-testing',()=>{
  assert.doesNotMatch(source,/@media\(orientation:landscape\)\{#hmtc-yt-panel\{left:auto/);
  assert.match(source,/#hmtc-yt-panel\{position:fixed;bottom:/);
  assert.match(source,/'left:8px;right:8px;[^\n]+margin:0 auto;/);
  assert.match(source,/html\.hmtc-mouse-input #hmtc-backdrop,html\.hmtc-mouse-input #hmtc-yt-backdrop/);
  assert.match(source,/if\(backdrop\)backdrop.hidden=!touchZonesAllowed\(\);/);
});

test('desktop bandwidth collection never opens or hides Tweaks for YouTube native statistics',()=>{
  for(const initiallyVisible of [false,true]){
    let visible=initiallyVisible,shows=0,hides=0;
    const classes=new Set();
    const player={isVideoInfoVisible:()=>visible,showVideoInfo(){shows++;visible=true;},
      hideVideoInfo(){hides++;visible=false;},getStatsForNerds:()=>({connection_speed:26820})};
    const pageDoc={getElementById:()=>null,querySelector:()=>null,querySelectorAll:()=>[],
      documentElement:{classList:{toggle(c,on){on?classes.add(c):classes.delete(c);}}}};
    const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>false});
    vm.runInContext(section('  function youtubeWatchBandwidth(',
      '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
    for(let i=0;i<3;i++){ctx.collector.start();assert.equal(ctx.collector.read().bandwidthKbps,26820);ctx.collector.stop();}
    assert.equal(shows,0);assert.equal(hides,0);assert.equal(visible,initiallyVisible);assert.equal(classes.size,0);
    player.showVideoInfo();ctx.collector.start();ctx.collector.stop();
    assert.equal(visible,true);assert.equal(hides,0);assert.equal(classes.size,0);
  }
});
test('switching from touch silent sampling releases ownership before native stats are opened by another extension',()=>{
  let allowed=true,visible=false,shows=0,hides=0;const classes=new Set();
  const player={isVideoInfoVisible:()=>visible,showVideoInfo(){shows++;visible=true;},hideVideoInfo(){hides++;visible=false;}};
  const pageDoc={getElementById:()=>({}),querySelector:()=>null,
    documentElement:{classList:{toggle(c,on){on?classes.add(c):classes.delete(c);}}}};
  const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>allowed});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
  ctx.collector.start();assert.equal(shows,1);assert.ok(classes.size);
  allowed=false;ctx.collector.start();assert.equal(hides,1);assert.equal(classes.size,0);
  player.showVideoInfo();ctx.collector.start();ctx.collector.stop();
  assert.equal(visible,true);assert.equal(hides,1);assert.equal(shows,2);
});
test('watch collector enables stats when a pre-rendered panel is hidden and the visibility API is absent',()=>{
  let shows=0,hides=0;const classes=new Set();
  const panel={getClientRects:()=>[{}],textContent:''};
  const player={showVideoInfo(){shows++;panel.textContent='Connection Speed 9800 Kbps';},
    hideVideoInfo(){hides++;panel.textContent='';},
    getVideoData:()=>({video_id:'vid1'})};
  const pageDoc={getElementById:()=>({}),querySelector:()=>panel,
    querySelectorAll:()=>[panel],
    defaultView:{getComputedStyle:()=>({display:'block',visibility:'hidden'})},
    documentElement:{classList:{toggle(c,on){on?classes.add(c):classes.delete(c);}}}};
  const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>true});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
  const started=ctx.collector.start();
  // Layout rects alone must not pass a visibility:hidden panel as "visible".
  assert.equal(shows,1);assert.equal(started.hidden,true);
  const net=ctx.collector.read();
  assert.equal(net.available,true);assert.equal(net.bandwidthKbps,9800);
  ctx.collector.stop();
  assert.equal(hides,1);assert.equal(classes.size,0);
});
test('watch collector verifies a lying visibility API once, then stops interfering when data flows',()=>{
  let shows=0,panel=null;
  const player={isVideoInfoVisible:()=>true,
    showVideoInfo(){shows++;panel={getClientRects:()=>[{}],
      textContent:'Connection Speed 12345 Kbps'};},
    getVideoData:()=>({video_id:'vid1'})};
  const pageDoc={getElementById:()=>({}),querySelector:()=>panel,
    querySelectorAll:()=>panel?[panel]:[],
    defaultView:{getComputedStyle:()=>({display:'block',visibility:'visible'})},
    documentElement:{classList:{toggle(){}}}};
  const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>true});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
  // API claims visible, but no readable panel and no sample: verify silently.
  ctx.collector.start();assert.equal(shows,1);
  assert.equal(ctx.collector.read().bandwidthKbps,12345);
  ctx.collector.start();ctx.collector.start();
  assert.equal(shows,1);
});
test('watch collector reads a genuinely visible user panel passively without hiding it',()=>{
  let shows=0,hides=0;const classes=new Set();
  const panel={getClientRects:()=>[{}],textContent:'Connection Speed 5000 Kbps'};
  const player={isVideoInfoVisible:()=>false,showVideoInfo(){shows++;},
    hideVideoInfo(){hides++;},getVideoData:()=>({video_id:'vid1'})};
  const pageDoc={getElementById:()=>({}),querySelector:()=>panel,
    querySelectorAll:()=>[panel],
    defaultView:{getComputedStyle:()=>({display:'block',visibility:'visible'})},
    documentElement:{classList:{toggle(c,on){on?classes.add(c):classes.delete(c);}}}};
  const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>true});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
  const started=ctx.collector.start();
  assert.equal(shows,0);assert.equal(started.hidden,false);
  assert.equal(ctx.collector.read().bandwidthKbps,5000);
  ctx.collector.stop();
  assert.equal(hides,0);assert.equal(classes.size,0);
});

test('desktop iframe monitor stays passive while explicit native toggle remains usable',()=>{
  let visible=false,shows=0,hides=0,silentState=false;
  const p={isVideoInfoVisible:()=>visible,showVideoInfo(){shows++;visible=true;},hideVideoInfo(){hides++;visible=false;}};
  const ctx=vm.createContext({player:()=>p,touchZonesAllowed:()=>false,
    monitor:{active:false,forced:false,manual:false},silent:on=>{silentState=on;},watchTouchZonePolicy(){}});
  vm.runInContext(section('    function isNativeVisible(p){','    function readStats(statusHint,diagnose=false) {'),ctx);
  vm.runInContext('startMonitor();stopMonitor();',ctx);assert.equal(shows,0);assert.equal(hides,0);
  vm.runInContext('toggleNative();startMonitor();stopMonitor();',ctx);
  assert.equal(visible,true);assert.equal(shows,1);assert.equal(hides,0);assert.equal(silentState,false);
  vm.runInContext('toggleNative()',ctx);assert.equal(visible,false);assert.equal(hides,1);
});

test('multiview formatting distinguishes missing metadata, real start, VOD and live',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function timestamp(n){','  async function readMultiviewClock(row){'),ctx);
  for(const value of [null,undefined,'',false,NaN,-1])assert.equal(ctx.timestamp(value),'—');
  assert.equal(ctx.playbackTimeText({ready:true,live:false,position:0,duration:0}),'—');
  assert.equal(ctx.playbackTimeText({ready:true,live:false,position:null,duration:3600}),'—');
  assert.equal(ctx.playbackTimeText({ready:true,live:false,position:0,duration:3600}),'00:00:00 / 01:00:00');
  assert.equal(ctx.playbackTimeText({ready:true,live:false,position:4085,duration:7674}),'01:08:05 / 02:07:54');
  assert.equal(ctx.playbackTimeText({ready:true,live:false,position:4085,duration:3600,live:true}),'01:08:05');
});
test('frame media clock requires metadata and rejects recycled video identity',()=>{
  let video={readyState:0,currentTime:0,duration:NaN},id='abcdefghijk',live=false;
  const ctx=vm.createContext({youtubeWatchLiveState:()=>({live})});
  vm.runInContext(section('  function readFrameClock(', '  function youtubeWatchLiveState('),ctx);
  const read=()=>ctx.readFrameClock({},()=>({getVideoData:()=>({video_id:id})}),()=>video,{},'abcdefghijk');
  assert.equal(read().ready,false);video={readyState:4,currentTime:4085,duration:7674};
  assert.equal(read().position,4085);assert.equal(read().duration,7674);
  live=true;video.duration=Infinity;assert.equal(read().live,true);assert.equal(read().duration,null);
  id='zyxwvutsrqp';assert.equal(read().ready,false);
});
test('multiview clock prefers actual media over stale wrapper zero and falls back without iframe access',async()=>{
  let fail=false;
  const ctx=vm.createContext({rpc:async()=>({ready:true,live:false,position:0,duration:0}),
    nativeRequest:async()=>{if(fail)throw Error('no injection');return {ready:true,live:false,position:120,duration:600};}});
  vm.runInContext(stateHelpers+section('  function timestamp(n){','  async function stats(){'),ctx);
  assert.equal(ctx.playbackTimeText(await ctx.readMultiviewClock({})), '00:02:00 / 00:10:00');
  fail=true;assert.equal(ctx.playbackTimeText(await ctx.readMultiviewClock({})),'—');
  ctx.rpc=async()=>({ready:true,live:false,position:60,duration:600});
  assert.equal(ctx.playbackTimeText(await ctx.readMultiviewClock({})),'00:01:00 / 00:10:00');
});
test('one failing wrapper method does not discard other playback fields',async()=>{
  const ctx=vm.createContext({});vm.runInContext(section('    async function snapshot(vm){','    // Multiview-wide autoplay'),ctx);
  const result=await ctx.snapshot({video:{status:'live'},ytPlayer:{getCurrentTime:()=>123,
    getDuration:()=>3600,getVolume(){throw Error('not ready');},getPlaybackRate:async()=>1.25}});
  assert.equal(result.position,123);assert.equal(result.duration,3600);assert.equal(result.rate,1.25);
  assert.equal(result.live,true);assert.equal(result.volume,undefined);
});
test('HUD is positioned inside its own player, never as a global body overlay',()=>{
  const button={style:{},classList:{toggle(){}},remove(){this.removed=true;}};
  const row={layoutId:1,videoId:'abcdefghijk'};
  const frame={isConnected:true,style:{},appendChild(el){el.parentNode=this;},
    contains(el){return el===this;},
    getBoundingClientRect:()=>({width:500,height:300,left:10,top:20,right:510,bottom:320})};
  const ctx=vm.createContext({hudCells:new Map(),hudSessionStop(){},createCornerHud:()=>button,
    isMulti:()=>true,hudPosition:()=> 'top-left',
    document:{elementsFromPoint:()=>[frame],fullscreenElement:null},
    innerHeight:1000,innerWidth:1200,displayCornerHud(){},clearTimeout(){}});
  vm.runInContext(section('  function positionCornerHud(button,rect,playerLocal=false){',
    '  const HUD_MODES='),ctx);
  vm.runInContext(section('  function hudCellDispose(cell){','  function hudSpeedValue(cell,kbps){'),ctx);
  ctx.attachCornerHud({querySelector:()=>frame},row);
  assert.equal(ctx.hudCells.get('1:abcdefghijk').button,button);
  assert.equal(button.parentNode,frame);
  assert.equal(button.style.left,'2px');assert.equal(button.style.top,'2px');
  assert.equal(button.style.maxWidth,'240px');
  ctx.hudCellDispose(ctx.hudCells.get('1:abcdefghijk'));assert.ok(button.removed);
  assert.match(source,/\.mv-frame > \.hmtc-corner-hud\{position:absolute!important/);
  assert.doesNotMatch(source,/hmtc-panel-open|panelButton/);
});
test('multiview HUD hides when Favorites or dialogs cover the selected corner',()=>{
  let multi=true,overlap=null,corner='top-left',hit=[];
  const frame={isConnected:true,parentElement:null,contains(el){return el===this||el===inside;}};
  const inside={closest:()=>null},drawer={closest:()=>null};
  const ctx=vm.createContext({isMulti:()=>multi,hudPosition:()=>corner,
    innerWidth:1200,innerHeight:800,
    document:{fullscreenElement:null,elementsFromPoint:(x,y)=>{hit=[x,y];return [overlap];}}});
  vm.runInContext(section('  function multiviewHudExposed(frame,rect){',
    '  function attachCornerHud(root,row){'),ctx);
  const rect={left:10,top:20,right:510,bottom:320,width:500,height:300};
  for(const [selected,expectX,expectY] of [
    ['top-left',19,29],['top-right',501,29],
    ['bottom-left',19,311],['bottom-right',501,311]
  ]){
    corner=selected;
    overlap=inside;assert.equal(ctx.multiviewHudExposed(frame,rect),true);
    assert.deepEqual(hit,[expectX,expectY]);
    overlap=drawer;assert.equal(ctx.multiviewHudExposed(frame,rect),false);
  }
  overlap=inside;frame.hidden=true;
  assert.equal(ctx.multiviewHudExposed(frame,rect),false);
  frame.hidden=false;frame.isConnected=false;
  assert.equal(ctx.multiviewHudExposed(frame,rect),false);
  frame.isConnected=true;multi=false;
  assert.equal(ctx.multiviewHudExposed(frame,rect),false);
});


test('HUD position setting persists and rejects invalid values',()=>{
  const store=new Map(),events=[];
  const ctx=vm.createContext({innerWidth:1200,innerHeight:800,
    document:{dispatchEvent:event=>events.push(event.type)},
    Event,GM_getValue:(key,fallback)=>store.has(key)?store.get(key):fallback,
    GM_setValue:(key,value)=>store.set(key,value),prompt:()=>null,alert(){}});
  vm.runInContext(section('  const HUD_KEY=','  const HUD_MODES='),ctx);
  assert.equal(vm.runInContext('hudPosition()',ctx),'top-left');
  assert.equal(ctx.setHudPosition('bottom-right'),true);
  assert.equal(vm.runInContext('hudPosition()',ctx),'bottom-right');
  assert.deepEqual(events,['hmtc:corner-hud-position']);
  assert.equal(ctx.setHudPosition('middle'),false);
  assert.equal(vm.runInContext('hudPosition()',ctx),'bottom-right');
  store.set('hmtc_corner_hud_position_v1','invalid');
  assert.equal(vm.runInContext('hudPosition()',ctx),'top-left');
});

test('HUD size defaults to 100%, persists, clamps and dispatches live updates',()=>{
  const saved=new Map(),events=[],sizeInputs=[{value:''},{value:''}],sizeLabels=[{textContent:''},{textContent:''}];
  const ctx=vm.createContext({innerWidth:1200,innerHeight:800,Event,
    document:{dispatchEvent:event=>events.push(event.type),querySelectorAll:sel=>
      sel.includes('data-control')?sizeInputs:sizeLabels},
    GM_getValue:(k,def)=>saved.has(k)?saved.get(k):def,
    GM_setValue:(k,v)=>saved.set(k,v),prompt:()=>null,alert(){}});
  vm.runInContext(section('  const HUD_KEY=','  const HUD_MODES='),ctx);
  assert.equal(ctx.hudSize(),100);
  for(const [request,expected] of [[70,70],[80,80],[100,100],[130,130],[180,180],[220,180],[40,70]]){
    assert.equal(ctx.setHudSize(request),true);
    assert.equal(ctx.hudSize(),expected);
    assert.ok(sizeInputs.every(x=>x.value===String(expected)));
    assert.ok(sizeLabels.every(x=>x.textContent===expected+'%'));
  }
  assert.equal(ctx.setHudSize('invalid'),false);
  saved.set('hmtc_corner_hud_size_v1',999);
  assert.equal(ctx.hudSize(),100);
  assert.equal(events.length,7);
  assert.ok(events.every(e=>e==='hmtc:corner-hud-size'));
});
test('HUD size uses proportional CSS variables and keeps all four corners',()=>{
  const saved=new Map(),attrs={},ctx=vm.createContext({
    GM_getValue:(k,def)=>saved.get(k)??def,
    GM_setValue:(k,v)=>saved.set(k,v),
    document:{dispatchEvent(){},querySelectorAll:()=>[]},
    Event,prompt:()=>null,alert(){},innerWidth:1200,innerHeight:800});
  vm.runInContext(section('  const HUD_KEY=','  const HUD_MODES='),ctx);
  const button={style:{setProperty(k,v){attrs[k]=v;}}};
  for(const [size,scale] of [[70,'0.7'],[100,'1'],[130,'1.3'],[180,'1.8']]){
    assert.equal(ctx.setHudSize(size),true);
    ctx.applyHudSize(button);
    assert.equal(attrs['--hmtc-hud-scale'],scale);
  }
  for(const text of [
    'font:800 calc(13px * var(--hmtc-hud-scale,1))/1.2',
    'font-size:calc(13px * var(--hmtc-hud-scale,1))!important;',
    'font-size:calc(9px * var(--hmtc-hud-scale,1))!important;',
    'padding:calc(2px * var(--hmtc-hud-scale,1)) calc(4px * var(--hmtc-hud-scale,1))!important;',
    'gap:calc(2px * var(--hmtc-hud-scale,1))!important;',
    'hmtc:corner-hud-size', 'data-control="hudSize"', 'data-id="hudSize"',
    'YouTube：调节播放信息大小', '播放信息：调整显示大小'
  ])assert.ok(source.includes(text),'missing '+text);
  assert.match(source,/\.hmtc-corner-hud\.hmtc-hud-right\{align-items:flex-end!important;text-align:right!important\}/);
  assert.match(source,/\.mv-frame > \.hmtc-corner-hud\{position:absolute!important;z-index:46!important/);
});

test('all four HUD corners use a 2px inset for fixed YouTube and local Holodex players',()=>{
  const store=new Map(),ctx=vm.createContext({innerWidth:1200,innerHeight:800,
    document:{dispatchEvent(){}},Event,
    GM_getValue:(key,fallback)=>store.has(key)?store.get(key):fallback,
    GM_setValue:(key,value)=>store.set(key,value),prompt:()=>null,alert(){}});
  vm.runInContext(section('  const HUD_KEY=','  const HUD_MODES='),ctx);
  const rect={left:10,top:20,right:510,bottom:320,width:500,height:300};
  const button=()=>({style:{},classList:{values:new Set(),toggle(k,v){
    if(v)this.values.add(k);else this.values.delete(k);
  }}});
  for(const [corner,vertical,horizontal] of [
    ['top-left','top','left'],['top-right','top','right'],
    ['bottom-left','bottom','left'],['bottom-right','bottom','right']
  ]){
    ctx.setHudPosition(corner);
    const yt=button(),multi=button();
    ctx.positionCornerHud(yt,rect);
    ctx.positionCornerHud(multi,rect,true);
    const otherVertical=vertical==='top'?'bottom':'top';
    const otherHorizontal=horizontal==='left'?'right':'left';
    assert.equal(yt.style[vertical],vertical==='top'?'22px':'482px');
    assert.equal(yt.style[horizontal],horizontal==='left'?'12px':'692px');
    assert.equal(yt.style[otherVertical],'auto');
    assert.equal(yt.style[otherHorizontal],'auto');
    assert.equal(multi.style[vertical],'2px');
    assert.equal(multi.style[horizontal],'2px');
    assert.equal(multi.style[otherVertical],'auto');
    assert.equal(multi.style[otherHorizontal],'auto');
    assert.equal(yt.style.maxWidth,'240px');
    assert.equal(multi.style.maxWidth,'240px');
    assert.equal(yt.classList.values.has('hmtc-hud-right'),horizontal==='right');
  }
  assert.match(source,/YouTube：选择播放信息角落/);
  assert.match(source,/播放信息：选择显示角落/);
  assert.match(source,/data-id="hudPosition"/);
  assert.match(source,/data-control="hudPosition"/);
});


test('v0.6.35 HUD gives the time and speed independent snug backplates',()=>{
  assert.match(source,/display:inline-flex!important;flex-direction:column!important/);
  assert.ok(source.includes('gap:calc(2px * var(--hmtc-hud-scale,1))!important;'));
  assert.match(source,/width:max-content!important;min-width:0!important/);
  assert.match(source,/\.hmtc-corner-hud\.hmtc-hud-right\{align-items:flex-end!important;text-align:right!important\}/);
  assert.match(source,/\.hmtc-corner-hud \.hmtc-hud-time\{display:block!important;flex:0 0 auto!important/);
  assert.match(source,/\.hmtc-corner-hud \.hmtc-hud-speed\{display:inline-flex!important;flex:0 1 auto!important/);
  assert.match(source,/\.hmtc-corner-hud\.hmtc-hud-right \.hmtc-hud-speed\{align-self:flex-end!important/);
  assert.match(source,/\.hmtc-corner-hud \.hmtc-hud-speed-unit\{flex:0 0 auto!important/);
  assert.ok(source.includes('font-size:calc(9px * var(--hmtc-hud-scale,1))!important;'));
  assert.match(source,/speed\.append\(value,unit,dot\)/);
  assert.doesNotMatch(source,/flex-direction:row-reverse/);
  assert.match(source,/\.hmtc-corner-hud\.hmtc-hud-cached \.hmtc-hud-cache-dot\{display:block!important\}/);
});
test('black background exists only on independently fitted time and speed rows',()=>{
  // Do not regress to the single over-wide black rectangle from v0.6.34.
  assert.match(source,/border:0!important;border-radius:0!important;padding:0!important;margin:0!important/);
  assert.match(source,/background:transparent!important;color:#FFC15A!important/);
  assert.match(source,/\.hmtc-corner-hud \.hmtc-hud-line\{box-sizing:border-box!important/);
  assert.match(source,/background:rgba\(10,13,20,\.77\)!important/);
  assert.match(source,/border:1px solid rgba\(255,255,255,\.15\)!important/);
  assert.ok(source.includes('padding:calc(2px * var(--hmtc-hud-scale,1)) calc(4px * var(--hmtc-hud-scale,1))!important;'));
  assert.match(source,/pointer-events:none!important;cursor:pointer!important/);
  assert.match(source,/pointer-events:auto!important;cursor:pointer!important/);
  assert.match(source,/\.mv-frame > \.hmtc-corner-hud\{position:absolute!important;z-index:46!important/);
});
test('HUD shortens each sub-hour clock independently and preserves hour boundaries and unknown values',()=>{
  const {ctx}=cornerHudContext(),button=ctx.createCornerHud();
  for(const [input,expected] of [['00:00:00','00:00'],['00:00:59','00:59'],['00:03:34','03:34'],
    ['00:59:59','59:59'],['01:00:00','01:00:00'],['01:03:34','01:03:34'],['100:00:00','100:00:00'],
    ['00:03:34 / 02:30:00','03:34 / 02:30:00'],['00:03:34 / 00:20:00','03:34 / 20:00'],['—','—'],['00:03:34 / —','03:34 / —']]){
    ctx.displayCornerHud(button,input,ctx.hudSpeedReading(12340));
    assert.equal(button._hmtcHudParts.time.textContent,expected);
  }
});

function cornerHudContext(){
  let now=10000,mode='speed',nextTimer=0;
  const timers=new Map();
  const node=()=>({children:[],attributes:{},hidden:false,isConnected:true,
    classList:{values:new Set(),toggle(k,on){on?this.values.add(k):this.values.delete(k);}},
    append(...children){this.children.push(...children);},setAttribute(k,v){this.attributes[k]=v;},
    addEventListener(k,fn){this.handlers??={};this.handlers[k]=fn;}});
  const ctx=vm.createContext({document:{createElement:node,dispatchEvent(){}},Event,
    GM_getValue:()=>mode,GM_setValue:(k,v)=>{mode=v;},Date:{now:()=>now},
    setTimeout(fn,ms){timers.set(++nextTimer,{fn,at:now+ms});return nextTimer;},
    clearTimeout:id=>timers.delete(id)});
  vm.runInContext(section("  const HUD_KEY=","  GM_addStyle([")+
    section('  function hudSpeedValue(cell,kbps){','  async function pollCornerHuds(){'),ctx);
  return {ctx,timers,setMode:v=>{mode=v;},setNow:v=>{now=v;},runNext(){
    const [id,t]=[...timers.entries()].sort((a,b)=>a[1].at-b[1].at)[0];
    timers.delete(id);now=t.at;t.fn();
  }};
}
test('HUD cache keeps original sample age, expires at six seconds and never leaks to a new video',()=>{
  const f=cornerHudContext(),a={},b={};
  assert.equal(f.ctx.hudSpeedValue(a,12340).text,'12.34 Mbps');
  f.setNow(13000);const stale=f.ctx.hudSpeedValue(a,NaN);
  assert.equal(stale.stale,true);assert.equal(stale.sampledAt,10000);
  f.setNow(16000);assert.equal(f.ctx.hudSpeedValue(a,NaN).stale,true);
  f.setNow(16001);assert.equal(f.ctx.hudSpeedValue(a,NaN).text,'—');
  assert.equal(f.ctx.hudSpeedValue(b,NaN).text,'—');
  f.setNow(9999);assert.equal(f.ctx.hudSpeedValue(a,NaN).text,'—');
});
test('HUD uses separate colored readings in all modes and cache timer expires without another request',()=>{
  const f=cornerHudContext(),button=f.ctx.createCornerHud(),parts=button._hmtcHudParts;
  const fresh=f.ctx.hudSpeedReading(12340);f.ctx.displayCornerHud(button,'01:02:03',fresh);
  assert.equal(parts.time.hidden,true);assert.equal(parts.speed.hidden,false);
  assert.equal(parts.value.textContent,'12.34');
  assert.equal(parts.unit.textContent,'Mbps');assert.equal(parts.unit.hidden,false);
  f.setNow(13000);const cached=f.ctx.hudSpeedReading(12340,true,10000);
  f.ctx.displayCornerHud(button,'01:02:03',cached);
  assert.equal(parts.value.textContent,'12.34');
  assert.equal(parts.unit.textContent,'Mbps');assert.ok(button.classList.values.has('hmtc-hud-cached'));
  assert.match(button.title,/距今 3\.0 秒/);assert.match(button.attributes['aria-label'],/最近一次读取/);
  assert.ok(!parts.value.textContent.includes('上次'));
  while(f.timers.size)f.runNext();
  assert.equal(parts.value.textContent,'—');assert.equal(parts.unit.hidden,true);
  assert.ok(!button.classList.values.has('hmtc-hud-cached'));
  for(const mode of ['time','both','off','speed']){
    f.setMode(mode);f.ctx.displayCornerHud(button,'01:02:03',fresh);
    assert.equal(parts.time.hidden,!['time','both'].includes(mode));
    assert.equal(parts.speed.hidden,!['speed','both'].includes(mode));assert.equal(parts.off.hidden,mode!=='off');
  }
  f.ctx.displayCornerHud(button,'01:02:03',f.ctx.hudSpeedReading(12340,true,15000));
  assert.equal(f.timers.size,1);f.ctx.displayCornerHud(button,'01:02:03',fresh);assert.equal(f.timers.size,0);
});
test('HUD appends the real live-edge gap to the time and keeps compact clock formatting',()=>{
  const f=cornerHudContext();
  assert.equal(f.ctx.hudLiveGapText(3.25),'-3.3s');
  assert.equal(f.ctx.hudLiveGapText(0),'');
  assert.equal(f.ctx.hudLiveGapText(16),'-16.0s');
  assert.equal(f.ctx.hudLiveGapText(65),'-1:05');
  assert.equal(f.ctx.hudLiveGapText(125.9),'-2:05');
  assert.equal(f.ctx.hudLiveGapText(null),'');
  assert.equal(f.ctx.hudLiveGapText(-1),'');
  assert.equal(f.ctx.hudTimeWithLiveGap('01:08:05',{live:true,liveEdgeGapSeconds:16}),'01:08:05 · -16.0s');
  assert.equal(f.ctx.hudTimeWithLiveGap('01:08:05',{live:true,liveEdgeGapSeconds:0}),'01:08:05');
  assert.equal(f.ctx.hudTimeWithLiveGap('01:08:05',{live:true,liveEdgeGapSeconds:null}),'01:08:05');
  assert.equal(f.ctx.hudTimeWithLiveGap('01:08:05',{live:false,liveEdgeGapSeconds:16}),'01:08:05');
  assert.equal(f.ctx.hudTimeWithLiveGap('—',{live:true,liveEdgeGapSeconds:16}),'—');
  assert.equal(f.ctx.compactHudTime('00:03:34 · -16.0s'),'03:34 · -16.0s');
  assert.equal(f.ctx.compactHudTime('00:03:34'),'03:34');
  assert.equal(f.ctx.compactHudTime('00:03:34 / 00:10:00'),'03:34 / 10:00');
  const button=f.ctx.createCornerHud();
  f.setMode('time');
  f.ctx.displayCornerHud(button,f.ctx.hudTimeWithLiveGap('00:03:34',{live:true,liveEdgeGapSeconds:16}),'—');
  assert.equal(button._hmtcHudParts.time.textContent,'03:34 · -16.0s');
});
test('frame clock measures the live-edge gap like the native -0:16 badge, not pipeline latency or 60:00 DVR window',()=>{
  let live=true;
  const ctx=vm.createContext({youtubeWatchLiveState:()=>({live})});
  vm.runInContext(section('  function readFrameClock(', '  function youtubeWatchLiveState('),ctx);
  // A pipeline-latency API reporting 0 must NOT be used: the playhead is
  // 16s behind the seekable edge, exactly what YouTube's badge shows.
  const p={getVideoData:()=>({video_id:'abcdefghijk'}),getLiveLatency:()=>0,getCurrentTime:()=>4085};
  const v={readyState:4,currentTime:4085,duration:Infinity,paused:false,
    seekable:{length:1,start:()=>0,end:()=>4101}};
  const clock=ctx.readFrameClock({},()=>p,()=>v,{},'abcdefghijk');
  assert.equal(clock.live,true);assert.equal(clock.liveEdgeGapSeconds,16);
  // Rolling 60:00 DVR window (seekable = [t, t+3600] or [0, 3600] matching video.duration)
  // must NOT report a fake 3600s (60:00) lag.
  const dvrDurationClock=ctx.readFrameClock({},()=>p,()=>({...v,currentTime:0,duration:3600,
    seekable:{length:1,start:()=>0,end:()=>3600}}),{},'abcdefghijk');
  assert.equal(dvrDurationClock.liveEdgeGapSeconds,null);
  const dvrSlidingClock=ctx.readFrameClock({},()=>p,()=>({...v,currentTime:120,duration:Infinity,
    seekable:{length:1,start:()=>120,end:()=>3720}}),{},'abcdefghijk');
  assert.equal(dvrSlidingClock.liveEdgeGapSeconds,null);
  // Native DOM "-0:16" badge overrides any rolling DVR seekable range.
  const domPlayer={...p,querySelector:sel=>sel.includes('.ytp-time-current')?{textContent:'-0:16'}:null};
  const domClock=ctx.readFrameClock({},()=>domPlayer,()=>({...v,currentTime:120,duration:3600,
    seekable:{length:1,start:()=>120,end:()=>3720}}),{},'abcdefghijk');
  assert.equal(domClock.liveEdgeGapSeconds,16);
  // getProgressState() isAtLiveHead and seekableEnd-current are honored.
  const headPlayer={...p,getProgressState:()=>({isAtLiveHead:true,current:120,seekableEnd:3720})};
  assert.equal(ctx.readFrameClock({},()=>headPlayer,()=>v,{},'abcdefghijk').liveEdgeGapSeconds,0);
  const behindPlayer={...p,getProgressState:()=>({isAtLiveHead:false,current:4085,seekableEnd:4101})};
  assert.equal(ctx.readFrameClock({},()=>behindPlayer,()=>({...v,seekable:{length:0}}),{},'abcdefghijk').liveEdgeGapSeconds,16);
  // Disabled .ytp-live-badge indicates at-live-edge (0s).
  const liveBadgePlayer={...p,querySelector:sel=>sel.includes('.ytp-live-badge')?{disabled:true}:null};
  assert.equal(ctx.readFrameClock({},()=>liveBadgePlayer,()=>({...v,seekable:{length:0}}),{},'abcdefghijk').liveEdgeGapSeconds,0);
  // No seekable range: no invented gap.
  const noRange=ctx.readFrameClock({},()=>p,()=>({...v,seekable:{length:0}}),{},'abcdefghijk');
  assert.equal(noRange.liveEdgeGapSeconds,null);
  // VOD never carries a live gap.
  live=false;
  const vod=ctx.readFrameClock({},()=>p,()=>({...v,duration:7674}),{},'abcdefghijk');
  assert.equal(vod.live,false);assert.equal(vod.liveEdgeGapSeconds,null);
});
test('watch HUD forwards cache timestamp and uses the same two-pixel viewport-safe position',()=>{
  const button={style:{},classList:{toggle(){}},isConnected:true},
    layer={appendChild(b){b.parentNode=this;}};
  let reading,rect={width:100,height:100,left:1150,top:20,right:1250,bottom:120};
  const ctx=vm.createContext({watchHud:null,document:{body:layer},innerWidth:1200,innerHeight:800,
    hudPosition:()=> 'top-left',
    createCornerHud:()=>button,hudWantsTime:()=>true,hudWantsSpeed:()=>true,
    hudPlaybackStarted:()=>true,readWatchClock:()=>({time:'01:02:03',state:{ready:true,playerState:1}}),bandwidth:{start(){},read:()=>({available:true,
      bandwidthKbps:12340,stale:true,sampledAt:10000})},
    hudSpeedReading:(kbps,stale,sampledAt)=>({kbps,stale,sampledAt}),
    hudTimeWithLiveGap:(t)=>t,
    displayCornerHud:(b,t,s)=>{reading=s;},clearTimeout(){}});
  vm.runInContext(section('  function positionCornerHud(button,rect,playerLocal=false){',
    '  const HUD_MODES='),ctx);
  vm.runInContext(section('    function refreshWatchHud(player){','    function refreshSheet(){'),ctx);
  ctx.refreshWatchHud({getBoundingClientRect:()=>rect});
  assert.equal(button.style.left,'1152px');assert.equal(button.style.top,'22px');
  assert.equal(button.style.maxWidth,'46px');assert.equal(reading.sampledAt,10000);assert.equal(reading.stale,true);
});

test('HUD rejects unstarted thumbnails even with live metadata, duration and a nonzero clock',()=>{
  const {ctx}=cornerHudContext();
  for(const playerState of [-1,0,5])assert.equal(ctx.hudPlaybackStarted({ready:true,live:true,
    position:4085,duration:7674,playerState}),false);
  for(const playerState of [1,2,3])assert.equal(ctx.hudPlaybackStarted({ready:true,position:0,playerState}),true);
  assert.equal(ctx.hudPlaybackStarted({ready:false,playerState:1}),false);
  assert.equal(ctx.hudPlaybackStarted({ready:true,live:true,position:0}),false);
  assert.equal(ctx.hudPlaybackStarted({ready:true,playing:true,position:0}),true);
});
test('ordinary watch HUD hides before playback and skips bandwidth reads until it starts',()=>{
  const {ctx}=cornerHudContext(),button=ctx.createCornerHud();button.style={};
  let playerState=5,reads=0;
  const layer={appendChild(b){b.parentNode=this;}};
  Object.assign(ctx,{watchHud:null,createCornerHud:()=>button,sheet:null,innerWidth:1200,innerHeight:800,
    document:{body:layer},hudWantsTime:()=>false,hudWantsSpeed:()=>true,
    readWatchClock:()=>({time:'01:02:03',state:{ready:true,live:true,playerState,position:3723}}),
    bandwidth:{start(){},stop(){},read(){reads++;return {available:true,bandwidthKbps:12340};}}});
  vm.runInContext(section('    function refreshWatchHud(player){','    function refreshSheet(){'),ctx);
  const player={getBoundingClientRect:()=>({width:400,height:300,left:0,top:0,right:400,bottom:300})};
  ctx.refreshWatchHud(player);assert.equal(button.hidden,true);assert.equal(reads,0);
  playerState=1;ctx.refreshWatchHud(player);assert.equal(button.hidden,false);assert.equal(reads,1);
  playerState=5;ctx.refreshWatchHud(player);assert.equal(button.hidden,true);assert.equal(reads,1);
});
test('speed-only multiview polls hidden thumbnails for playback but never reads their bandwidth',async()=>{
  const f=cornerHudContext(),ctx=f.ctx,button=ctx.createCornerHud(),calls=[];
  let playerState=5;
  const row={layoutId:1,videoId:'abcdefghijk'},cell={key:'1:abcdefghijk',videoId:row.videoId,
    button,frame:{getBoundingClientRect:()=>({width:500,height:300})},
    viewportVisible:true,playbackActive:false,lastSpeed:null};
  Object.assign(ctx,{hudCells:new Map([[cell.key,cell]]),rowMap:new Map([[cell.key,row]]),
    hudBusy:false,installed:true,isMulti:()=>true,multiviewHudExposed:()=>true,
    playbackTimeText:()=> '01:08:05',
    readMultiviewClock:async()=>({ready:true,live:true,playerState,position:4085}),
    nativeFrame:()=>({frame:{contentWindow:{}},origin:'https://www.youtube.com'}),
    nativeRequest:async(r,action)=>{calls.push(action);return {available:true,bandwidthKbps:12340};},
    hudSessionStop(){calls.push('stop');},clearHudCells(){}});
  vm.runInContext(section('  async function pollCornerHuds(){','  function hudModeChanged(){'),ctx);
  await ctx.pollCornerHuds();assert.equal(button.hidden,true);assert.ok(!calls.includes('stats'));
  playerState=1;await ctx.pollCornerHuds();assert.equal(button.hidden,false);assert.ok(calls.includes('stats'));
  assert.equal(cell.speed.text,'12.34 Mbps');assert.ok(cell.lastSpeed);
  playerState=5;calls.length=0;await ctx.pollCornerHuds();
  assert.equal(button.hidden,true);assert.equal(cell.lastSpeed,null);assert.ok(!calls.includes('stats'));
});

const desktopSource=section("  const DESKTOP_TAG=","  const HUD_KEY=");
function desktopEnv(){
  const handlers=new Map(),sent=[],styles=[];
  const document={fullscreenElement:null,body:{appendChild(p){p.parentNode=this;}},
    addEventListener(n,fn){if(!handlers.has(n))handlers.set(n,[]);handlers.get(n).push(fn);}};
  const parent={postMessage:(m,o)=>sent.push({m,o})};
  const ctx=vm.createContext({document,window:{parent,addEventListener(){}},
    GM_addStyle:s=>styles.push(s),touchZonesAllowed:()=>false,innerWidth:1000,innerHeight:800,
    Date,Map,Number,Math,URL,location:{ancestorOrigins:[]},setInterval:()=>1,clearInterval(){}});
  vm.runInContext(desktopSource,ctx);
  const fire=(name,event)=>{for(const handler of handlers.get(name)||[])handler(event);};
  return {ctx,handlers,fire,sent,styles,parent,document};
}
function contextEvent(x=300,y=200,extra={}){
  return {button:2,clientX:x,clientY:y,target:{closest:()=>null},
    preventDefault(){this.prevented=true;},stopPropagation(){this.stopped=true;},...extra};
}
const testPlayer=()=>({contains:()=>true,getBoundingClientRect:()=>({left:0,top:0,width:600,height:400}),getVideoData:()=>({video_id:'abcdefghijk'})});
test('central right-click covers full height, exact two-thirds width, no other mouse actions',()=>{
  const {ctx}=desktopEnv(),p=testPlayer();
  for(const [x,y,want] of [[100,0,true],[500,400,true],[300,1,true],[300,399,true],[99,200,false],[501,200,false],[300,-1,false],[300,401,false]])
    assert.equal(!!ctx.desktopContextPoint(contextEvent(x,y),p),want,`${x},${y}`);
  for(const extra of [{button:0},{button:1},{ctrlKey:true},{altKey:true},{shiftKey:true},{metaKey:true}])
    assert.equal(ctx.desktopContextPoint(contextEvent(300,200,extra),p),null);
  assert.equal(ctx.desktopContextPoint(contextEvent(300,200,{target:{closest:()=>({})}}),p),null);
  ctx.touchZonesAllowed=()=>true;assert.equal(ctx.desktopContextPoint(contextEvent(),p),null);
});
test('new YouTube full-bleed player shell opens stats while unrelated page areas remain native',()=>{
  const {ctx}=desktopEnv(),player=testPlayer(),shell={};
  player.id='movie_player';
  player.contains=()=>false;
  player.closest=s=>s==='#full-bleed-container'?shell:null;
  shell.contains=t=>t.type==='overlay';
  const overlay={type:'overlay',closest:()=>null};
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.desktopContextCheck(
    contextEvent(300,200,{target:overlay}),player).point)),{x:300,y:200});
  const unrelated={type:'comments',closest:()=>null};
  assert.equal(ctx.desktopContextCheck(contextEvent(300,200,{target:unrelated}),player).point,null);
  assert.match(ctx.desktopContextCheck(contextEvent(300,200,{target:unrelated}),player).reason,/不属于当前播放画面/);
  const ui={type:'overlay',closest:selector=>selector.includes('button,a,input')?{}:null};
  assert.equal(ctx.desktopContextPoint(contextEvent(300,200,{target:ui}),player),null);
});
test('right-click diagnostics return a reason for modifier, player, region and native controls',()=>{
  const {ctx}=desktopEnv(),player=testPlayer();
  assert.match(ctx.desktopContextCheck(contextEvent(300,200,{ctrlKey:true}),player).reason,/修饰键/);
  assert.match(ctx.desktopContextCheck(contextEvent(300,200),null).reason,/未识别/);
  assert.match(ctx.desktopContextCheck(contextEvent(10,200),player).reason,/中间/);
  const control={closest:()=>({})};
  assert.match(ctx.desktopContextCheck(contextEvent(300,200,{target:control}),player).reason,/交互元素/);
  assert.equal(ctx.desktopContextCheck(contextEvent(300,200),player).reason,'符合右键呼出条件');
});
test('v0.6.39 removes temporary right-click diagnostics but retains live error logging',()=>{
  assert.doesNotMatch(source,/lastRightClick|YouTube：右键呼出诊断/);
  assert.match(source,/window\.addEventListener\('contextmenu',handleWatchRightClick,\{capture:true\}\)/);
  assert.match(source,/console\.warn\('\[HMTC\] YouTube 右键面板打开失败'/);
  assert.match(source,/function appendStaticPanelMarkup\(root,markup\)/);
  assert.match(source,/GM_registerMenuCommand\('诊断多视图自动播放状态'/);
});
test('YouTube window capture opens once and stops only eligible right-click events',()=>{
  const {ctx,document}=desktopEnv(),winHandlers={};
  ctx.window={addEventListener:(type,callback,options)=>{
    assert.equal(type,'contextmenu');
    assert.equal(options.capture,true);
    winHandlers[type]=callback;
  }};
  let opened=0,point;
  const player=testPlayer();
  Object.assign(ctx,{supported:()=>true,p:()=>player,open:p=>{opened++;point=p;ctx.sheet.hidden=false;},
    sheet:{hidden:true},Date,location:{pathname:'/watch'}});
  vm.runInContext(section('    const handleWatchRightClick=',"    document.addEventListener('hmtc:corner-hud-change'"),ctx);
  const valid=contextEvent();winHandlers.contextmenu(valid);
  assert.equal(valid.prevented,true);assert.equal(valid.stopped,true);
  assert.equal(opened,1);assert.equal(ctx.sheet.hidden,false);
  assert.equal(point.x,300);
  const excluded=contextEvent(300,200,{target:{closest:()=>({})}});
  winHandlers.contextmenu(excluded);assert.equal(opened,1);assert.equal(excluded.prevented,undefined);
  const outside=contextEvent(10);
  winHandlers.contextmenu(outside);assert.equal(opened,1);assert.equal(outside.prevented,undefined);
  const withModifier=contextEvent(300,200,{shiftKey:true});
  winHandlers.contextmenu(withModifier);assert.equal(opened,1);assert.equal(withModifier.prevented,undefined);
});

test('compact panel placement avoids all viewport edges and stays fixed when pointer moves',()=>{
  const {ctx,fire}=desktopEnv();
  for(const a of [{x:0,y:0},{x:999,y:0},{x:0,y:799},{x:999,y:799}]){
    const p=ctx.desktopPanelCoordinates(a,320,480,1000,800);
    assert.ok(p.x>=8&&p.x+320<=992);assert.ok(p.y>=8&&p.y+480<=792);
  }
  const panel={hidden:false,classList:{toggle(){}},style:{},getBoundingClientRect:()=>({width:320,height:480})};
  ctx.presentPanel(panel,{x:100,y:100});assert.equal(panel.style.left,'110px');assert.equal(panel.style.top,'110px');
  fire('pointermove',{pointerType:'mouse',clientX:900,clientY:700});ctx.desktopPanelReflow();
  assert.equal(panel.style.left,'110px');assert.equal(panel.style.top,'110px');
  ctx.innerWidth=400;ctx.innerHeight=600;ctx.desktopPanelReflow();
  assert.ok(parseFloat(panel.style.left)+320<=392);assert.ok(parseFloat(panel.style.top)+480<=592);
});
test('panel mounts within full-screen container; mobile clears desktop positioning',()=>{
  const {ctx,document}=desktopEnv(),classes=new Set();
  const layer={tagName:'DIV',appendChild(p){p.parentNode=this;}};document.fullscreenElement=layer;
  const panel={hidden:false,classList:{toggle(c,on){on?classes.add(c):classes.delete(c);}},
    style:{removeProperty(k){delete this[k];}},getBoundingClientRect:()=>({width:320,height:400})};
  ctx.presentPanel(panel,{x:500,y:300});assert.equal(panel.parentNode,layer);assert.ok(classes.has('hmtc-desktop-panel'));
  document.fullscreenElement={tagName:'IFRAME'};assert.equal(ctx.desktopMountAllowed(),false);
  document.fullscreenElement=null;ctx.touchZonesAllowed=()=>true;ctx.presentPanel(panel);
  assert.equal(panel.style.left,undefined);assert.equal(panel.style.top,undefined);assert.equal(classes.size,0);
});
test('outside left-click dismisses without consuming playback or control input',()=>{
  const {ctx,fire}=desktopEnv();let closed=0;ctx.installDesktopDismiss(()=>closed++);
  const e=contextEvent(0,0,{button:0});fire('pointerdown',e);
  assert.equal(closed,1);assert.equal(e.prevented,undefined);assert.equal(e.stopped,undefined);
  fire('pointerdown',contextEvent(0,0,{button:0,target:{closest:()=>({})}}));assert.equal(closed,1);
  fire('pointerdown',contextEvent());assert.equal(closed,1);
});
test('iframe right-click requires trusted pairing, current video and non-expired configuration',()=>{
  const {ctx,parent,fire,sent,document}=desktopEnv();let now=10000,id='abcdefghijk';
  ctx.Date={now:()=>now};const p=testPlayer();p.getVideoData=()=>({video_id:id});
  const bridge=ctx.installDesktopFrameBridge('abcdefghijk',()=>p,new Set(['https://holodex.net']));
  let e=contextEvent();fire('contextmenu',e);assert.equal(e.prevented,undefined);
  assert.equal(bridge.configure({source:{},origin:'https://holodex.net'},{videoId:id,enabled:true}),false);
  assert.equal(bridge.configure({source:parent,origin:'https://evil.example'},{videoId:id,enabled:true}),false);
  bridge.configure({source:parent,origin:'https://holodex.net'},{videoId:id,enabled:true});
  e=contextEvent();fire('contextmenu',e);assert.equal(e.prevented,true);assert.equal(sent.at(-1).m.type,'open');assert.equal(sent.at(-1).m.x,.3);
  e=contextEvent(10);fire('contextmenu',e);assert.equal(e.prevented,undefined);
  document.fullscreenElement={tagName:'DIV'};e=contextEvent();fire('contextmenu',e);assert.equal(e.prevented,undefined);
  document.fullscreenElement=null;id='zyxwvutsrqp';e=contextEvent();fire('contextmenu',e);assert.equal(e.prevented,undefined);
  id='abcdefghijk';now+=5001;e=contextEvent();fire('contextmenu',e);assert.equal(e.prevented,undefined);
});
test('iframe forwards dismissal and Escape without cancelling underlying events',()=>{
  const {ctx,parent,fire,sent}=desktopEnv();
  const bridge=ctx.installDesktopFrameBridge('abcdefghijk',testPlayer,new Set(['https://holodex.net']));
  bridge.configure({source:parent,origin:'https://holodex.net'},{videoId:'abcdefghijk',enabled:true});
  const e=contextEvent(0,0,{button:0});fire('pointerdown',e);fire('keydown',{key:'Escape'});
  assert.deepEqual(sent.map(x=>x.m.type),['dismiss','escape']);assert.equal(e.prevented,undefined);
});
test('parent validates frame origin, window and coordinates, then opens correct video at scaled point',()=>{
  const {ctx}=desktopEnv(),opened=[];const row={videoId:'abcdefghijk',layoutId:'1'};
  const origin='https://www.youtube.com',win={};
  const frame={contentWindow:win,getBoundingClientRect:()=>({left:600,top:100,width:300,height:200})};
  Object.assign(ctx,{YT_ORIGINS:new Set([origin]),rowMap:new Map([['1:abcdefghijk',row]]),
    isMulti:()=>true,nativeFrame:()=>({frame,origin}),settings:null,sheet:{hidden:false},
    closeSettings(){},openSheet:(r,p)=>opened.push({r,p}),closeSheet(){},observeMouseInput(){}});
  vm.runInContext(section('  function configureDesktopFrame(row){',"  window.addEventListener('message',event=>{"),ctx);
  function send(extra={},eventExtra={}){ctx.receiveDesktopFrameMessage({origin,source:win,
    data:{tag:'hmtc-desktop-panel-v1',type:'open',videoId:row.videoId,x:.5,y:.5,...extra},...eventExtra});}
  send({}, {origin:'https://evil.example'});send({}, {source:{}});send({videoId:'zyxwvutsrqp'});send({x:NaN});send({x:1.01});assert.equal(opened.length,0);
  send();assert.equal(opened[0].r,row);assert.equal(opened[0].p.x,750);assert.equal(opened[0].p.y,200);
  ctx.rowMap.clear();send();assert.equal(opened.length,1);
});

test('embedded body-level controls portal is eligible while unrelated outside targets and buttons are excluded',()=>{
  const {ctx}=desktopEnv();const p=testPlayer();p.id='movie_player';p.contains=()=>false;
  const portalTarget={closest:selector=>selector==='#player-controls,.ytPlayerControlsContainerHost'?{}:null};
  assert.ok(ctx.desktopContextPoint(contextEvent(300,200,{target:portalTarget}),p));
  assert.equal(ctx.desktopContextPoint(contextEvent(300,200,{target:{closest:()=>null}}),p),null);
  assert.equal(ctx.desktopContextPoint(contextEvent(300,200,{target:{closest:()=>({})}}),p),null);
  p.id='other-player';assert.equal(ctx.desktopContextPoint(contextEvent(300,200,{target:portalTarget}),p),null);
});
test('video-centered panel stays centered as content and video bounds change and clamps only at viewport edges',()=>{
  const {ctx}=desktopEnv();let rect={left:200,top:100,width:600,height:400};
  const video={isConnected:true,getBoundingClientRect:()=>rect};let height=300;
  const panel={hidden:false,classList:{toggle(){}},style:{},getBoundingClientRect:()=>({width:320,height})};
  ctx.presentPanel(panel,ctx.desktopVideoAnchor(video));assert.equal(panel.style.left,'340px');assert.equal(panel.style.top,'150px');
  height=400;ctx.positionDesktopPanel(panel);assert.equal(panel.style.top,'100px');
  rect={left:0,top:0,width:300,height:200};ctx.desktopPanelReflow();
  assert.equal(panel.style.left,'8px');assert.equal(panel.style.top,'8px');
});
test('iframe announces readiness before configuration, then retries after an expired lease',()=>{
  const {ctx,document,parent,sent}=desktopEnv();document.referrer='https://holodex.net/multiview';
  let timer,now=10000;ctx.Date={now:()=>now};ctx.setInterval=fn=>{timer=fn;return 1;};
  const bridge=ctx.installDesktopFrameBridge('abcdefghijk',testPlayer,new Set(['https://holodex.net']));
  assert.equal(sent[0].m.type,'ready');assert.equal(bridge.status().paired,false);
  bridge.configure({source:parent,origin:'https://holodex.net'},{videoId:'abcdefghijk',enabled:true});
  timer();assert.equal(sent.length,1);now+=5001;timer();assert.equal(sent.length,2);assert.equal(sent.at(-1).m.type,'ready');
  assert.equal(bridge.status().paired,false);
});
test('parent replies to validated iframe readiness without depending on list refresh',()=>{
  const {ctx}=desktopEnv(),config=[];const origin='https://www.youtube.com',win={postMessage:(m,o)=>config.push({m,o})};
  const row={videoId:'abcdefghijk',layoutId:'1'};
  Object.assign(ctx,{YT_ORIGINS:new Set([origin]),rowMap:new Map([['1:abcdefghijk',row]]),isMulti:()=>true,
    nativeFrame:()=>({frame:{contentWindow:win},origin}),NATIVE_TAG:'hmtc-youtube-stats-v1',nativeSequence:0});
  vm.runInContext(section('  function configureDesktopFrame(row){',"  window.addEventListener('message',event=>{"),ctx);
  ctx.receiveDesktopFrameMessage({origin,source:win,data:{tag:'hmtc-desktop-panel-v1',type:'ready',videoId:row.videoId}});
  assert.equal(config[0].m.action,'desktopPanelConfig');assert.equal(config[0].m.enabled,true);assert.equal(config[0].o,origin);
});

const metricHelpers=section('  function currentResolution(value){','  const HUD_KEY=');
test('current resolution displays one value with frame rate, including different optimal resolution',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  assert.equal(ctx.currentResolution('1280x720@60 / 1280x720@60'),'1280×720@60');
  assert.equal(ctx.currentResolution('1280x720@59.94 / 1920x1080@60'),'1280×720@59.94');
  assert.equal(ctx.currentResolution('1920 × 1080'),'1920×1080');
  assert.equal(ctx.currentResolution(null),'');assert.equal(ctx.currentResolution('auto'),'');
});
test('latency reads explicit seconds, milliseconds and nested JSON; never infers generic latency or buffer',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  for(const [value,want] of [[{liveLatencySeconds:0},0],[{live_latency_ms:1250},1.25],
    [{diagnostics:{live_latency_seconds:'2.50'}},2.5],['{"stats":{"liveLatencyMs":2500}}',2.5],
    ['Live Latency 1500 ms',1.5],['Live Latency (ms): 1250',1.25],['直播延迟 3.25 秒',3.25],
    [{latency:9,buffer_health_seconds:3},null],[{liveLatencySeconds:null},null],
    [{liveLatencySeconds:-1},null],['Live Latency 123',null]])
    assert.equal(ctx.nativeLatencySeconds(value),want,JSON.stringify(value));
});
function frameStatsContext(p,live=true){
  const doc={querySelector:()=>null};
  const ctx=vm.createContext({document:doc,page:{document:doc},player:()=>p,videoId:'abcdefghijk',
    controls:{video:()=>null},monitor:{active:false,forced:false,manual:false},isNativeVisible:()=>false,
    youtubeWatchLiveState:()=>({live})});
  vm.runInContext(metricHelpers+stateHelpers+section('    const number = value => {','    // YouTube sometimes computes')+
    section('    function readStats(statusHint,diagnose=false) {',"    window.addEventListener('message',async event"),ctx);
  return ctx;
}
test('complete early metrics do not skip a later API carrying live latency',()=>{
  let lateCalls=0;
  const p={getStatsForNerdsData:()=>({bandwidth_kbps:42000,buffer_health_seconds:2.6,
    resolution:'1280x720@60 / 1280x720@60'}),getVideoStats:()=>{lateCalls++;return {liveLatencyMs:1750};}};
  const ctx=frameStatsContext(p);const result=ctx.readStats();
  assert.equal(result.liveLatencySeconds,1.75);assert.ok(lateCalls>0);assert.equal(result.resolution,'1280×720@60');
});
test('live getter fills missing latency, while unavailable and VOD remain explicit without invented zero',()=>{
  let calls=0;const p={getLiveLatency:()=>{calls++;return 1.25;}};
  assert.equal(frameStatsContext(p).readStats().liveLatencySeconds,1.25);
  p.getLiveLatency=()=>null;const missing=frameStatsContext(p).readStats();
  assert.equal(missing.liveLatencySeconds,null);assert.equal(missing.latencyReason,'未提供');
  p.getLiveLatency=()=>{calls++;return 5;};const before=calls;
  const vod=frameStatsContext(p,false).readStats();assert.equal(vod.liveLatencySeconds,null);
  assert.equal(vod.latencyReason,'非直播');assert.equal(calls,before);
});
test('normal desktop right-click inside panel closes without reaching video opener or native menu',()=>{
  let touch=false,closed=0,handler;
  const ctx=vm.createContext({touchZonesAllowed:()=>touch});vm.runInContext(metricHelpers,ctx);
  ctx.bindPanelRightClose({addEventListener:(name,fn)=>{assert.equal(name,'contextmenu');handler=fn;}},()=>closed++);
  const right=contextEvent();handler(right);assert.equal(closed,1);assert.equal(right.prevented,true);assert.equal(right.stopped,true);
  handler(contextEvent(0,0,{ctrlKey:true}));assert.equal(closed,1);
  touch=true;handler(contextEvent());assert.equal(closed,1);
});
test('sheet renders a single current resolution and updates media kind',()=>{
  const fields={},ui=statusPanel();const ctx=vm.createContext({active:null,sheet:ui.panel,field:(k,v)=>fields[k]=v,Date});
  vm.runInContext(metricHelpers+stateHelpers+section('  let lastHolodexSpeed=null;','  function updateSheetRate(data){'),ctx);
  ctx.renderYouTubeStats({live:true,resolution:'1280x720@60 / 1280x720@60'});
  assert.equal(fields.resolution,'1280×720@60');assert.equal(ui.badge.textContent,'直播');
  ctx.renderYouTubeStats({live:false,resolution:'1920x1080@60'});assert.equal(ui.badge.textContent,'录像');
});

test('archived live streams are recordings even when isLiveContent remains true',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function readFrameClock(','  // YouTube\'s own watch/live/shorts'),ctx);
  const p={getVideoData:()=>({video_id:'abcdefghijk',isLiveContent:true,isLive:false}),
    getPlayerResponse:()=>({videoDetails:{videoId:'abcdefghijk',isLiveContent:true,lengthSeconds:'7674'}})};
  const v={readyState:4,currentTime:4085,duration:7674};
  const state=ctx.youtubeWatchLiveState({},()=>p,()=>v,{});
  assert.equal(state.live,false);assert.equal(ctx.playbackKindLabel(state),'录像');
  vm.runInContext(section('  function timestamp(n){','  function mergePlaybackClock('),ctx);
  assert.equal(ctx.playbackTimeText(ctx.readFrameClock({},()=>p,()=>v,{},'abcdefghijk')),'01:08:05 / 02:07:54');
});
test('current broadcast metadata preserves live classification with finite DVR duration',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function readFrameClock(','  // YouTube\'s own watch/live/shorts'),ctx);
  const p={getVideoData:()=>({video_id:'abcdefghijk',isLiveContent:true}),getPlayerResponse:()=>({videoDetails:{videoId:'abcdefghijk'},
    microformat:{playerMicroformatRenderer:{liveBroadcastDetails:{isLiveNow:true}}}})};
  const v={readyState:4,currentTime:3000,duration:3600};
  assert.equal(ctx.readFrameClock({},()=>p,()=>v,{},'abcdefghijk').live,true);
});
test('historical flag and unrelated recommended live badges do not prove the current video is live',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function readFrameClock(','  // YouTube\'s own watch/live/shorts'),ctx);
  let globalQueries=0;const doc={querySelector(){globalQueries++;return {getBoundingClientRect:()=>({width:20,height:20})};}};
  const p={getVideoData:()=>({video_id:'abcdefghijk',isLiveContent:true}),querySelector:()=>null};
  const state=ctx.youtubeWatchLiveState(doc,()=>p,()=>({readyState:4,duration:3600}),{});
  assert.equal(state.live,null);assert.equal(state.reason,'historic-live-flag-only');assert.equal(globalQueries,0);
});
test('stale SPA response cannot classify another video as live; ended broadcasts override old live flags',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function readFrameClock(','  // YouTube\'s own watch/live/shorts'),ctx);
  const p={getVideoData:()=>({video_id:'abcdefghijk',isLiveContent:true}),getPlayerResponse:()=>({videoDetails:{videoId:'zyxwvutsrqp'},
    microformat:{playerMicroformatRenderer:{liveBroadcastDetails:{isLiveNow:true}}}}),querySelector:()=>null};
  assert.equal(ctx.youtubeWatchLiveState({},()=>p,()=>({}),{}).live,null);
  p.getVideoData=()=>({video_id:'abcdefghijk',isLive:true});
  p.getPlayerResponse=()=>({videoDetails:{videoId:'abcdefghijk'},microformat:{playerMicroformatRenderer:{liveBroadcastDetails:{endTimestamp:'2026-10-20T00:00:00Z'}}}});
  assert.equal(ctx.youtubeWatchLiveState({},()=>p,()=>({}),{}).live,false);
});
test('recording duration falls back to player API then matching video details, without losing current position',()=>{
  const ctx=vm.createContext({});vm.runInContext(section('  function readFrameClock(','  // YouTube\'s own watch/live/shorts'),ctx);
  const p={getVideoData:()=>({video_id:'abcdefghijk',isLive:false}),getDuration:()=>7200,
    getPlayerResponse:()=>({videoDetails:{videoId:'abcdefghijk',lengthSeconds:'7674'}})};
  const v={readyState:1,currentTime:4085,duration:NaN};
  let clock=ctx.readFrameClock({},()=>p,()=>v,{},'abcdefghijk');
  assert.equal(clock.duration,7200);assert.equal(clock.durationSource,'player-api');assert.equal(clock.position,4085);
  p.getDuration=()=>null;clock=ctx.readFrameClock({},()=>p,()=>v,{},'abcdefghijk');
  assert.equal(clock.duration,7674);assert.equal(clock.durationSource,'video-details');
});
test('Holodex past status and wrapper duration fill unknown frame data; confirmed live evidence takes precedence',()=>{
  const ctx=vm.createContext({});vm.runInContext(stateHelpers+section('  function timestamp(n){','  async function stats(){'),ctx);
  const result=ctx.mergePlaybackClock({ready:true,position:300,duration:null,live:null},
    {ready:true,status:'past',duration:7200,live:false},{status:'past'});
  assert.equal(result.live,false);assert.equal(result.liveReason,'holodex-past');assert.equal(result.duration,7200);assert.equal(result.durationSource,'holodex-api');
  assert.equal(ctx.playbackTimeText(result),'00:05:00 / 02:00:00');
  const live=ctx.mergePlaybackClock({ready:true,live:true,liveReason:'broadcast-details',duration:3600},null,{status:'past'});
  assert.equal(live.live,true);assert.equal(live.liveReason,'broadcast-details');
});
test('latency diagnostics distinguish absent APIs, ambiguous units, recordings and unknown classification',()=>{
  let ctx=frameStatsContext({});let report=ctx.readStats(undefined,true);
  assert.equal(report.latencyDiagnostics.reasonCode,'no-latency-api');assert.equal(report.latencyDiagnostics.getter.supported,false);
  ctx=frameStatsContext({getVideoStats:()=>({live_latency:7})});report=ctx.readStats(undefined,true);
  assert.equal(report.latencyDiagnostics.reasonCode,'unrecognized-latency-units');
  assert.ok(report.latencyDiagnostics.sources.some(s=>s.fields?.includes('live_latency')));
  ctx=frameStatsContext({},null);assert.equal(ctx.readStats('past',true).latencyDiagnostics.reasonCode,'not-live');
  assert.equal(ctx.readStats(undefined,true).latencyDiagnostics.reasonCode,'media-type-unknown');
});
test('red LIVE badge is the single jump action in header on both Holodex and YouTube panels',()=>{
  for(const template of [section('  function makeSheet(){','  function closeSheet('),section('    function makePanel(){','    function open(')]){
    const head=template.indexOf('class="head"');
    const badge=template.indexOf('class="hmtc-media-kind hmtc-live-jump"');
    const grid=template.indexOf('<div class="grid">');
    assert.ok(head>=0&&badge>head&&grid>badge,'LIVE control must be in header before grid');
    assert.equal((template.match(/data-action="goLive"/g)||[]).length,1);
    assert.doesNotMatch(template,/hmtc-go-live|追到最新直播<\/button>/);
    assert.match(template,/aria-label="尚未确认直播状态，不能追新" disabled/);
  }
  assert.match(source,/:is\(#hmtc-sheet,#hmtc-yt-panel\) \.head button\.hmtc-live-jump\{/);
  assert.doesNotMatch(source,/#hmtc-sheet button\.hmtc-go-live/);
});
test('LIVE red badge is clickable only on confirmed live streams, not VOD or unknown',()=>{
  const attributes={};
  const badge={dataset:{},disabled:true,
    setAttribute(k,v){attributes[k]=v;}};
  const metric={dataset:{},hidden:false};
  const label={textContent:''},value={},time={textContent:''};
  const panel={querySelector:q=>({
    '[data-hmtc-media-kind]':badge,'[data-action="goLive"]':badge,
    '[data-hmtc-latency-metric]':metric,'[data-hmtc-latency-label]':label,
    '[data-hmtc-latency-value]':value,'[data-hmtc-time-label]':time
  })[q]||null};
  const ctx=vm.createContext({});
  vm.runInContext(stateHelpers,ctx);
  ctx.renderMediaKind(panel,{live:null});
  assert.equal(badge.disabled,true);
  assert.equal(attributes['aria-disabled'],'true');
  ctx.renderMediaKind(panel,{live:false});
  assert.equal(badge.disabled,true);
  assert.equal(badge.textContent,'录像');
  assert.equal(metric.hidden,true);
  ctx.renderMediaKind(panel,{live:true});
  assert.equal(badge.disabled,false);
  assert.equal(badge.textContent,'直播');
  assert.equal(attributes['aria-disabled'],'false');
  assert.match(attributes['aria-label'],/点击追到最新直播进度/);
  // Stats may refresh during a seek; it must not re-enable pending actions.
  badge.dataset.pending='1';
  ctx.renderMediaKind(panel,{live:true});
  assert.equal(badge.disabled,true);
  delete badge.dataset.pending;
  ctx.renderMediaKind(panel,{live:true});
  assert.equal(badge.disabled,false);
  assert.match(source,/if\(btn\.dataset\.kind!=='live'\|\|btn\.disabled\|\|btn\.dataset\.pending==='1'\)return/);
  assert.match(source,/await nativeRequest\(row,'goLive',3500\)/);
  assert.match(source,/expectedVideoId&&id&&expectedVideoId!==id/);
});
test('panel badge explicitly labels live, recording and unknown states',()=>{
  const badge={dataset:{}};const panel={querySelector:q=>q==='[data-hmtc-media-kind]'?badge:null};const ctx=vm.createContext({});
  vm.runInContext(stateHelpers,ctx);ctx.renderMediaKind(panel,{live:false});assert.equal(badge.textContent,'录像');assert.equal(badge.dataset.kind,'vod');
  ctx.renderMediaKind(panel,{live:true});assert.equal(badge.textContent,'直播');
  ctx.renderMediaKind(panel,{live:null});assert.equal(badge.textContent,'待确认');
});

test('reported YouTube live_latency_secs payload is parsed without a getter or native overlay',()=>{
  const payload={bandwidth_kbps:42000,live_latency_style:'LOW_LATENCY',live_latency_secs:'3.125',live_latency_samples:[3.1,3.15]};
  const ctx=frameStatsContext({getStatsForNerds:()=>payload,getVideoStats:()=>({latency_class:2,lowlatency:true})});
  const result=ctx.readStats(undefined,true);
  assert.equal(result.liveLatencySeconds,3.125);assert.equal(result.latencyDiagnostics.reasonCode,'available');
  assert.equal(result.latencyDiagnostics.getter.supported,false);
  assert.ok(result.latencyDiagnostics.sources.some(x=>x.method==='getStatsForNerds'&&x.latencySeconds===3.125));
});
test('explicit secs key accepts real zero and distinguishes an invalid value from unknown units',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  assert.equal(ctx.nativeLatencySeconds({live_latency_secs:0}),0);
  assert.equal(ctx.nativeLatencySeconds('{"stats":{"live_latency_secs":"2.75"}}'),2.75);
  for(const value of [null,'',-1,NaN]){
    const frame=frameStatsContext({getStatsForNerds:()=>({live_latency_secs:value})});
    const result=frame.readStats(undefined,true);
    assert.equal(result.liveLatencySeconds,null);assert.equal(result.latencyDiagnostics.reasonCode,'latency-value-invalid');
  }
  assert.equal(ctx.nativeLatencySeconds({live_latency_style:'LOW_LATENCY',live_latency_samples:[3],latency_class:2,lowlatency:true}),null);
});

test('diagnostics preserve missing, invalid and unit-bearing scalar latency values',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  for(const [value,type,preview] of [[undefined,'undefined','undefined'],[null,'null','null'],
    [-1,'number','-1'],[NaN,'number','NaN'],[Infinity,'number','Infinity'],
    ['', 'string','""'],['12.5 s','string','"12.5 s"']]){
    const detail=ctx.latencyValueDetails({live_latency_secs:value})[0];
    assert.equal(detail.field,'live_latency_secs');assert.equal(detail.type,type);assert.equal(detail.preview,preview);
  }
  assert.equal(ctx.latencyValueDetails('{"stats":{"live_latency_secs":null}}')[0].type,'null');
});

test('diagnostics avoid accessors, cycles, unbounded output and unrelated payload data',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  let reads=0;const raw={url:'https://private.example/token',live_latency_secs:{secret:'private'},live_latency_ms:[1,2]};
  Object.defineProperty(raw,'liveLatencySeconds',{get(){reads++;throw Error('getter');}});raw.self=raw;
  const result=ctx.latencyValueDetails(raw);
  assert.equal(reads,0);assert.equal(result.length,3);
  assert.equal(result.find(x=>x.field==='liveLatencySeconds').type,'accessor');
  assert.equal(result.find(x=>x.field==='live_latency_ms').type,'array');
  assert.ok(!JSON.stringify(result).includes('private'));
  const text=ctx.latencyValueDetails({live_latency_secs:'https://private.example/token'})[0];
  assert.ok(!text.preview.includes('private'));
  const deep={};let next=deep;for(let i=0;i<10;i++)next=next.child={};next.live_latency_secs=1;
  assert.equal(ctx.latencyValueDetails(deep).length,0);
  assert.ok(ctx.latencyValueDetails(Array.from({length:100},()=>({live_latency_secs:1}))).length<=16);
});

test('actual readStats diagnostics include value types and distinguish the zero-argument source',()=>{
  const ctx=frameStatsContext({getStatsForNerds:(...args)=>({live_latency_secs:args.length?'12.5 s':null})});
  const result=ctx.readStats(undefined,true);
  const sources=result.latencyDiagnostics.sources;
  assert.equal(sources.find(x=>x.method==='getStatsForNerds').values[0].type,'null');
  assert.equal(sources.find(x=>x.method==='getStatsForNerds(0)').values[0].preview,'"12.5 s"');
  assert.equal(result.liveLatencySeconds,12.5);
  assert.equal(ctx.readStats().latencyDiagnostics,undefined);
});

test('reported 0.00s and explicit unit suffixes parse with correct scaling without accepting junk or negative values',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers,ctx);
  for(const [raw,want] of [['0.00s',0],['2.75 s',2.75],['1250ms',1.25],['2 seconds',2],['3 秒',3]]){
    assert.equal(ctx.nativeLatencySeconds({live_latency_secs:raw}),want);
  }
  assert.equal(ctx.nativeLatencySeconds({live_latency_ms:'2s'}),2);
  assert.equal(ctx.nativeLatencySeconds({live_latency_ms:'1250'}),1.25);
  for(const raw of ['-1s','Infinitys','NaNs','2s junk','2frames','0x20s',''])
    assert.equal(ctx.nativeLatencySeconds({live_latency_secs:raw}),null);
  const result=frameStatsContext({getStatsForNerds:()=>({live_latency_secs:'0.00s',live_latency_samples:[]})}).readStats(undefined,true);
  assert.equal(result.liveLatencySeconds,0);assert.equal(result.latencyDiagnostics.reasonCode,'available');
});

test('status row separates live latency from title, disappears on recordings and resets on unknown media',()=>{
  const ctx=vm.createContext({});vm.runInContext(stateHelpers,ctx);const ui=statusPanel();
  ctx.renderMediaKind(ui.panel,{live:true});ctx.renderLatency(ui.panel,{liveLatencySeconds:0});
  assert.equal(ui.badge.textContent,'直播');assert.equal(ui.label.textContent,'直播延迟');
  assert.equal(ui.value.textContent,'0.00 s');assert.equal(ui.metric.hidden,false);
  assert.equal(ui.metric.dataset.state,'available');
  ctx.renderLatency(ui.panel,{liveLatencySeconds:null});assert.equal(ui.value.textContent,'暂未提供');
  ctx.renderLatency(ui.panel,{liveLatencySeconds:null,liveEdgeGapSeconds:16});assert.equal(ui.value.textContent,'16.00 s');
  ctx.renderLatency(ui.panel,{liveLatencySeconds:0,liveEdgeGapSeconds:16});assert.equal(ui.value.textContent,'16.00 s');
  ctx.renderMediaKind(ui.panel,{live:false});assert.equal(ui.metric.hidden,true);assert.equal(ui.time.textContent,'录像 · 播放时间');
  ctx.renderMediaKind(ui.panel,{live:null});assert.equal(ui.metric.hidden,false);assert.equal(ui.value.textContent,'识别中');
  assert.equal(ui.label.textContent,'视频状态');assert.equal(ui.time.textContent,'播放时间');
  for(const fragment of [section('    function makePanel(){','    function open('),section('  function makeSheet(){','  function closeSheet(')]){
    if(!fragment)continue;
    assert.ok(fragment.indexOf('data-hmtc-media-kind')<fragment.indexOf('aria-label="关闭'));
  }
});

test('watch page latency reader accepts the real payload, handles failing APIs and preserves missing values',()=>{
  const ctx=vm.createContext({});vm.runInContext(metricHelpers+stateHelpers,ctx);
  const p={getLiveLatency(){throw Error('unavailable');},getStatsForNerds:()=>({live_latency_secs:'0.00s'})};
  assert.equal(ctx.readPlayerLatency(p).liveLatencySeconds,0);
  assert.equal(ctx.readPlayerLatency({getStatsForNerds:()=>({live_latency_secs:null})}).liveLatencySeconds,null);
  assert.ok(source.includes("text('time',hudTimeWithLiveGap(currentClock.time,currentClock.state));"));
});

// Minimal DOM movement model: verifies node identity and restoration, while
// real browser checks cover computed typography, wrapping and hit testing.
function compactPanelFixture(){
  class Node{
    constructor(){this.children=[];this.dataset={};this.classList={toggle(){}};}
    appendChild(node){node.remove();this.children.push(node);node.parentNode=this;return node;}
    remove(){if(this.parentNode){const a=this.parentNode.children;a.splice(a.indexOf(this),1);this.parentNode=null;}}
    before(node){node.remove();const a=this.parentNode.children;a.splice(a.indexOf(this),0,node);node.parentNode=this.parentNode;}
    after(node){node.remove();const a=this.parentNode.children;a.splice(a.indexOf(this)+1,0,node);node.parentNode=this.parentNode;}
    replaceWith(node){this.before(node);this.remove();}
    querySelectorAll(){return [];}
  }
  const panel=new Node(),head=new Node(),grid=new Node(),ui=statusPanel();
  const items={speed:new Node(),time:new Node(),resolution:new Node(),buffer:new Node()};
  for(const node of [head,items.speed,grid])panel.appendChild(node);
  for(const node of [items.time,items.buffer,items.resolution])grid.appendChild(node);
  const values={speed:items.speed,position:items.time,resolution:items.resolution,health:items.buffer};
  panel.querySelector=selector=>{
    if(selector==='.head')return head;
    for(const [field,node] of Object.entries(values))if(selector.includes('[data-field="'+field+'"]'))return {closest:()=>node};
    return ui.panel.querySelector(selector);
  };
  return {panel,head,grid,items,ui,document:{createElement:()=>new Node(),createComment:()=>new Node()}};
}
function compactContext(fixture){
  const ctx=vm.createContext({document:fixture.document});
  vm.runInContext(section('  function prepareDesktopMetrics(','  function desktopPanelReflow(')+stateHelpers,ctx);return ctx;
}
test('desktop compaction reuses readings in a 2x2 grid and survives repeated updates',()=>{
  const f=compactPanelFixture(),ctx=compactContext(f);ctx.prepareDesktopMetrics(f.panel,true);
  const c=f.panel._hmtcCompact;assert.ok(c);assert.equal(c.rows.length,2);
  ctx.syncDesktopMetrics(f.panel);
  assert.deepEqual(c.rows[0].children,[f.items.time,f.items.resolution]);
  assert.deepEqual(c.rows[1].children,[f.items.speed,f.items.buffer]);
  ctx.renderMediaKind(f.panel,{live:false});assert.equal(f.ui.time.textContent,'录像时间');
  ctx.renderMediaKind(f.panel,{live:null});assert.equal(f.ui.badge.hidden,true);
  ctx.renderMediaKind(f.panel,{live:true});assert.equal(f.ui.badge.hidden,false);
  ctx.prepareDesktopMetrics(f.panel,true);assert.equal(f.panel._hmtcCompact,c);
  assert.equal(c.rows.flatMap(r=>r.children).length,4);
});
test('returning to touch restores original DOM order and mobile labels without duplicating or replacing readings',()=>{
  const f=compactPanelFixture(),ctx=compactContext(f),original=f.panel.children.slice(),grid=f.grid.children.slice();
  ctx.prepareDesktopMetrics(f.panel,true);ctx.renderMediaKind(f.panel,{live:false});ctx.prepareDesktopMetrics(f.panel,false);
  assert.equal(f.panel._hmtcCompact,undefined);assert.deepEqual(f.panel.children,original);assert.deepEqual(f.grid.children,grid);
  assert.equal(f.ui.time.textContent,'录像 · 播放时间');assert.equal(f.ui.badge.hidden,false);
  ctx.prepareDesktopMetrics(f.panel,true);assert.ok(f.panel._hmtcCompact);
  ctx.prepareDesktopMetrics(f.panel,false);assert.deepEqual(f.grid.children,grid);
});

function watchFullscreenHarness({initialEnabled,mobile=true,pathname='/watch',landscape=false,mode='resolve'}={}){
  const store=new Map();
  if(initialEnabled!==undefined)store.set('hmtc_yt_landscape_auto_fullscreen_v1',initialEnabled);
  const requests=[],exits=[];
  const makeClassList=()=>{const s=new Set();return {add:c=>s.add(c),remove:c=>s.delete(c),contains:c=>s.has(c),has:c=>s.has(c)};};
  const body={classList:makeClassList()};
  const watchAncestor={classList:makeClassList(),parentElement:body};
  const overlay={contains:()=>false};
  const ytmPlayer={
    id:'ytm-player',
    isConnected:true,
    classList:makeClassList(),
    parentElement:watchAncestor,
    contains:node=>node===player||node===overlay,
    requestFullscreen(opts){
      requests.push({target:'ytm-player',opts});
      if(mode==='reject')return Promise.reject(new Error('not allowed'));
      doc.fullscreenElement=ytmPlayer;
      ctx.onWatchFullscreenChange();
      return Promise.resolve();
    }
  };
  const player={
    id:'movie_player',
    isConnected:true,
    classList:makeClassList(),
    parentElement:ytmPlayer,
    contains:node=>node===player,
    closest:sel=>sel==='ytm-player'?ytmPlayer:null,
    requestFullscreen(opts){
      requests.push({target:'movie_player',opts});
      if(mode==='reject')return Promise.reject(new Error('not allowed'));
      doc.fullscreenElement=player;
      ctx.onWatchFullscreenChange();
      return Promise.resolve();
    }
  };
  const checkbox={checked:false};
  let refreshCount=0;
  const doc={
    fullscreenElement:null,
    documentElement:{classList:makeClassList()},
    body,
    querySelector:sel=>sel==='#player-control-overlay,ytm-custom-control'?overlay:null,
    exitFullscreen(){
      exits.push(doc.fullscreenElement?.id||'unknown');
      doc.fullscreenElement=null;
      ctx.onWatchFullscreenChange();
      return Promise.resolve();
    }
  };
  const screenObj={orientation:{type:landscape?'landscape-primary':'portrait-primary'}};
  const ctx=vm.createContext({
    location:{pathname},
    innerWidth:landscape?844:390,
    innerHeight:landscape?390:844,
    navigator:{userAgent:mobile?'Mozilla/5.0 (Linux; Android 14)':'Mozilla/5.0 (Windows NT 10.0)',userActivation:{isActive:true}},
    window:{matchMedia:q=>({matches:mobile?q==='(pointer:coarse)':true}),screen:screenObj},
    document:doc,
    page:{document:doc},
    supported:()=>/^\/(?:watch(?:\/|$)|live\/|shorts\/)/.test(ctx.location.pathname),
    p:()=>player,
    video:()=>({webkitDisplayingFullscreen:false}),
    sheet:{querySelector:sel=>sel==='[data-id="ytFullscreenAuto"]'?checkbox:null},
    setting:(k,d)=>store.has(k)?store.get(k):d,
    GM_getValue:(k,d)=>store.has(k)?store.get(k):d,
    GM_setValue:(k,v)=>store.set(k,v),
    refresh:()=>{refreshCount++;}
  });
  const code=section('    const ytFullscreenAutoKey=','    let watchHud=null;')+
    '\nthis.watchAutoEnabled=watchAutoEnabled;\nthis.isWebFullscreenActive=isWebFullscreenActive;';
  vm.runInContext(code,ctx);
  return {ctx,doc,player,ytmPlayer,watchAncestor,requests,exits,checkbox,screenObj,store,
    refreshes:()=>refreshCount,setMode(m){mode=m;},setOrientation(land){
      ctx.innerWidth=land?844:390;ctx.innerHeight=land?390:844;
      screenObj.orientation.type=land?'landscape-primary':'portrait-primary';
    }};
}
test('YouTube mobile watch auto-fullscreen defaults to on, picks outer ytm-player container, and restores on portrait',async()=>{
  const h=watchFullscreenHarness();
  assert.equal(h.ctx.watchAutoEnabled(),true);
  h.ctx.syncWatchAutoFullscreenUi();assert.equal(h.checkbox.checked,true);
  h.setOrientation(true);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.requests.length,1);assert.equal(h.requests[0].target,'ytm-player');
  assert.equal(h.doc.fullscreenElement,h.ytmPlayer);
  h.setOrientation(false);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(h.exits,['ytm-player']);assert.equal(h.doc.fullscreenElement,null);
});
test('YouTube mobile watch falls back to CSS web-fullscreen when native fullscreen is rejected and restores on portrait',async()=>{
  const h=watchFullscreenHarness({mode:'reject'});
  // 第1次被浏览器拒绝 -> 自动切入 CSS 网页铺满全屏兜底
  h.setOrientation(true);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.requests.length,1);assert.equal(h.doc.fullscreenElement,null);
  assert.equal(h.ctx.isWebFullscreenActive(),true);
  assert.equal(h.doc.documentElement.classList.has('hmtc-yt-web-fullscreen'),true);
  assert.equal(h.ytmPlayer.classList.has('hmtc-yt-fs-host'),true);
  assert.equal(h.watchAncestor.classList.has('hmtc-yt-fs-ancestor'),true);
  assert.ok(h.refreshes()>=1);
  // 转回竖屏 -> 自动退出 CSS 网页全屏并清理所有辅助类
  h.setOrientation(false);h.ctx.reconcileWatchFullscreen();
  assert.equal(h.ctx.isWebFullscreenActive(),false);
  assert.equal(h.doc.documentElement.classList.has('hmtc-yt-web-fullscreen'),false);
  assert.equal(h.ytmPlayer.classList.has('hmtc-yt-fs-host'),false);
  assert.equal(h.watchAncestor.classList.has('hmtc-yt-fs-ancestor'),false);
  // 连续第2次转横屏（仍无激活被拒绝）-> 依然能自动进入 CSS 网页全屏
  h.setOrientation(true);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.requests.length,2);
  assert.equal(h.ctx.isWebFullscreenActive(),true);
  // 若用户在 CSS 网页全屏下手动点击了原生全屏升级为系统全屏 -> 自动清除 CSS 类，回竖屏时正常退出系统全屏
  h.doc.fullscreenElement=h.ytmPlayer;h.ctx.onWatchFullscreenChange();
  assert.equal(h.ctx.isWebFullscreenActive(),false);
  assert.equal(h.ytmPlayer.classList.has('hmtc-yt-fs-host'),false);
  h.setOrientation(false);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.deepEqual(h.exits,['ytm-player']);assert.equal(h.doc.fullscreenElement,null);
});
test('YouTube mobile watch suppresses re-entry after manual exit in landscape and clears web-fullscreen when leaving watch',async()=>{
  const h=watchFullscreenHarness({mode:'resolve'});
  h.setOrientation(true);h.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h.requests.length,1);
  // 用户主动退出系统全屏：同一横屏周期内不再拉起系统或 CSS 全屏
  h.doc.fullscreenElement=null;h.ctx.onWatchFullscreenChange();
  h.ctx.reconcileWatchFullscreen();
  assert.equal(h.requests.length,1);assert.equal(h.ctx.isWebFullscreenActive(),false);
  h.setOrientation(false);h.ctx.reconcileWatchFullscreen();
  h.setOrientation(true);h.ctx.reconcileWatchFullscreen();
  assert.equal(h.requests.length,2);
  // 在 CSS 网页全屏期间跳转到非视频页或关闭开关时立即退出网页全屏
  const h2=watchFullscreenHarness({mode:'reject'});
  h2.setOrientation(true);h2.ctx.reconcileWatchFullscreen();
  await new Promise(r=>setTimeout(r,0));
  assert.equal(h2.ctx.isWebFullscreenActive(),true);
  h2.ctx.location.pathname='/';h2.ctx.reconcileWatchFullscreen();
  assert.equal(h2.ctx.isWebFullscreenActive(),false);
});
test('YouTube auto-fullscreen ignores desktop, Shorts, portrait manual fullscreen, and disabled setting',async()=>{
  const desktop=watchFullscreenHarness({mobile:false});
  desktop.setOrientation(true);desktop.ctx.reconcileWatchFullscreen();
  assert.equal(desktop.requests.length,0);
  const shorts=watchFullscreenHarness({pathname:'/shorts/abc'});
  shorts.setOrientation(true);shorts.ctx.reconcileWatchFullscreen();
  assert.equal(shorts.requests.length,0);
  const portraitManual=watchFullscreenHarness();
  portraitManual.doc.fullscreenElement=portraitManual.ytmPlayer;
  portraitManual.ctx.onWatchFullscreenChange();
  portraitManual.ctx.reconcileWatchFullscreen();
  assert.equal(portraitManual.exits.length,0);
  const disabled=watchFullscreenHarness({initialEnabled:false});
  disabled.setOrientation(true);disabled.ctx.reconcileWatchFullscreen();
  assert.equal(disabled.requests.length,0);
});

test('watch collector handles opacity:0 panels, multi-panel DOM, getVideoStats and alternate speed formats',()=>{
  let shows=0,shownReal=false;
  const hiddenPanel={getClientRects:()=>[{}],textContent:'',style:'opacity:0'};
  const realPanel={getClientRects:()=>[{}],textContent:'',style:'opacity:1'};
  const player={
    showVideoInfo(){shows++;shownReal=true;realPanel.textContent='Connection Speed 12\u00a0345 Kbps';},
    hideVideoInfo(){},
    getVideoData:()=>({video_id:'vid2'})
  };
  const pageDoc={
    getElementById:()=>({}),
    querySelector:()=>hiddenPanel,
    querySelectorAll:()=>[hiddenPanel,realPanel],
    defaultView:{getComputedStyle:el=>el===hiddenPanel?
      {display:'block',visibility:'visible',opacity:'0'}:
      {display:shownReal?'block':'none',visibility:'visible',opacity:'1'}},
    documentElement:{classList:{toggle(){}}}
  };
  const ctx=vm.createContext({pageDoc,player,touchZonesAllowed:()=>true,Set});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx);
  assert.equal(ctx.collector.start().hidden,true);
  assert.equal(shows,1);
  assert.equal(ctx.collector.read().bandwidthKbps,12345);

  const statsPlayer={getVideoStats:()=>({bandwidth_in_kbps:'23,5 Mbps'})};
  const ctx2=vm.createContext({pageDoc:{querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,documentElement:{classList:{toggle(){}}}},player:statsPlayer,touchZonesAllowed:()=>false,Set});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx2);
  assert.equal(ctx2.collector.read().bandwidthKbps,23500);
  assert.equal(ctx2.collector.read().source,'getVideoStats');

  const altPanel={getClientRects:()=>[{}],textContent:'Bandwidth: 8,5 Mbps'};
  const ctx3=vm.createContext({pageDoc:{querySelectorAll:()=>[altPanel],querySelector:()=>altPanel,getElementById:()=>null,defaultView:{getComputedStyle:()=>({display:'block',visibility:'visible',opacity:'1'})},documentElement:{classList:{toggle(){}}}},player:{},touchZonesAllowed:()=>false,Set});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx3);
  assert.equal(ctx3.collector.read().bandwidthKbps,8500);
  assert.ok(source.includes("const allowSilentBandwidth=()=>touchZonesAllowed()||"));
  assert.ok(source.includes("const bandwidth=youtubeWatchBandwidth(page.document,p,allowSilentBandwidth);"));
  assert.ok(source.includes("if(!allowSilentBandwidth())bandwidth.stop();"));

  // wrappedJSObject unwrapping and diagTag checks
  let wrappedShows=0;
  const wrappedPlayer={
    wrappedJSObject:{
      showVideoInfo(){wrappedShows++;},
      getStatsForNerds:()=>({bandwidth_kbps:14500})
    }
  };
  const ctx4=vm.createContext({pageDoc:{querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>({}),documentElement:{classList:{toggle(){}}}},player:wrappedPlayer,touchZonesAllowed:()=>true,Set});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx4);
  assert.equal(ctx4.collector.start().hidden,true);
  assert.equal(wrappedShows,1);
  assert.equal(ctx4.collector.read().bandwidthKbps,14500);

  const ctx5=vm.createContext({pageDoc:{querySelectorAll:()=>[],querySelector:()=>null,getElementById:()=>null,documentElement:{classList:{toggle(){}}}},player:{},touchZonesAllowed:()=>true,Set});
  vm.runInContext(section('  function youtubeWatchBandwidth(',
    '  // HTMLMediaElement.duration')+'\nvar collector=youtubeWatchBandwidth(pageDoc,()=>player);',ctx5);
  assert.equal(ctx5.collector.read().diagTag,'no-api');
});


