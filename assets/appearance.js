'use strict';

const Appearance=(()=>{
  const key='mangaAppearanceV1';
  const defaults={mode:'dark',background:'#141418',button:'#202026',accent:'#82b5ff',text:100,cover:'normal',density:'comfort',haptic:false};
  const accents=[['Голубой','#82b5ff'],['Фиолетовый','#b7a3ff'],['Мятный','#82d9b2'],['Розовый','#fa90a6'],
    ['Оранжевый','#ffbe82'],['Жёлтый','#f0d675'],['Серебристый','#c1c1c9']];
  const modes={light:'Светлая',dark:'Тёмная',amoled:'AMOLED',system:'Системная',material:'Material You',winter:'Новогодняя',custom:'Пользовательская'};
  const system=matchMedia('(prefers-color-scheme: dark)');
  const hex=value=>/^#[\da-f]{6}$/i.test(value||'');
  let settings={...defaults},refreshPreview=null;
  try{
    const old=JSON.parse(localStorage.getItem(key)||'null');
    if(old&&Object.hasOwn(modes,old.mode)){
      settings.mode=old.mode;
      for(const field of ['background','button','accent'])if(hex(old[field]))settings[field]=old[field];
      if([90,100,110,120,130].includes(old.text))settings.text=old.text;
      if(['small','normal','large'].includes(old.cover))settings.cover=old.cover;
      if(['compact','comfort'].includes(old.density))settings.density=old.density;
      settings.haptic=old.haptic===true;
    }else if(preference==='light')settings.mode='light';
  }catch{}
  const toRgb=color=>[1,3,5].map(i=>parseInt(color.slice(i,i+2),16));
  const luminance=color=>toRgb(color).map(x=>x/255).map(x=>x<=0.04045?x/12.92:((x+.055)/1.055)**2.4)
    .reduce((sum,x,i)=>sum+x*[.2126,.7152,.0722][i],0);
  const contrast=(a,b)=>{
    const x=luminance(a),y=luminance(b);
    return (Math.max(x,y)+.05)/(Math.min(x,y)+.05);
  };
  const mix=(a,b,part)=>{
    const other=toRgb(b);
    return '#'+toRgb(a).map((value,i)=>Math.round(value*(1-part)+other[i]*part).toString(16).padStart(2,'0')).join('');
  };
  const readableOn=color=>contrast(color,'#ffffff')>=contrast(color,'#000000')?'#ffffff':'#000000';
  function palette(state){
    const dark={background:'#141418',button:'#202026',surface:'#202026',ink:'#f5f5f5',muted:'#a0a0aa'};
    const light={background:'#f7f7fa',button:'#ebebf0',surface:'#eeeeF2',ink:'#202028',muted:'#555560'};
    let base=dark;
    if(state.mode==='light'||(['material','system'].includes(state.mode)&&!system.matches))base=light;
    if(state.mode==='amoled')base={...dark,background:'#000000',surface:'#17171c',button:'#202025'};
    if(state.mode==='custom')return state;
    const wallpaper=state.mode==='material'&&window.App?.systemAccent?.(system.matches);
    return {...base,accent:hex(wallpaper)?wallpaper:state.accent||defaults.accent};
  }
  function applyTokens(element,colors){
    const {background:bg,button,accent}=colors;
    const ink=colors.ink||readableOn(bg);
    const panel=colors.surface||mix(bg,ink,.055);
    const surface=contrast(ink,panel)>=4.5?panel:bg;
    const legible=color=>Math.min(contrast(color,bg),contrast(color,surface))>=4.5;
    const subdued=colors.muted||mix(ink,bg,.22);
    const muted=legible(subdued)?subdued:ink;
    let active=accent;
    for(let i=1;i<=10&&!legible(active);i++)active=mix(accent,ink,i/10);
    if(!legible(active))active=ink;
    const pill=surface;
    const vars={bg,surface,soft:button,ink,muted,line:mix(bg,ink,.23),accent:active,pill,
      'button-ink':readableOn(button),'active-bg':accent,'active-ink':readableOn(accent)};
    Object.entries(vars).forEach(([name,value])=>element.style.setProperty('--'+name,value));
    return luminance(bg)<.35;
  }
  function apply(state=settings){
    const root=document.documentElement;
    const colors=palette(state);
    const dark=applyTokens(root,colors);
    root.dataset.theme=dark?'dark':'light';
    root.dataset.appearance=state.mode;
    root.dataset.cover=state.cover;root.dataset.density=state.density;
    root.style.setProperty('--scale-text',String(state.text/100));
    $('welcomeTitle').textContent=state.mode==='winter'?'С Новым годом!':'Что читаем сегодня?';
    root.style.colorScheme=root.dataset.theme;
    if(window.App?.browserColors){
      const token=name=>root.style.getPropertyValue('--'+name);
      App.browserColors(token('bg'),token('surface'),token('active-bg'),token('ink'),token('active-ink'));
    }
    if(window.App?.appearance)App.appearance(colors.background,dark);else window.App?.theme?.(dark);
  }
  function render(){
    const body=$('appearanceBody');
    body.replaceChildren();
    let draft={...settings};
    const select=document.createElement('select');
    select.setAttribute('aria-label','Тема');
    for(const [mode,label] of Object.entries(modes))select.add(new Option(label,mode));
    select.value=draft.mode;
    const form=text('div','','appearanceOptions');
    const custom=text('div','','paletteFields');
    const preview=text('section','','appearancePreview');
    const mock=text('div','','appearanceMock'),mockBook=text('div','','mockBook');
    const recent=library.reduce((latest,entry)=>!latest||entry.time>latest.time?entry:latest,null)?.snap;
    if(recent)paintCover(mockBook,{...recent,title:cleanReadingTitle(recent)},{ref:readingSource(recent)?.ref});
    else mockBook.append(window.Experience?.icon('book')||text('span','▤'));
    const meter=document.createElement('progress');meter.value=0.56;meter.max=1;meter.setAttribute('aria-label','Пример прогресса');
    mock.append(mockBook,text('strong',recent?cleanReadingTitle(recent):'МангаПолка'),meter,text('span','Читать','previewActive'));
    preview.append(text('h2','Предварительный просмотр'),mock);
    const swatches=text('div','','palettePresets');
    let selectAccent;
    for(const [label,color] of accents){
      const swatch=action('',()=>selectAccent(color),'accentSample');
      swatch.style.setProperty('--sample',color);swatch.title=label;
      swatch.setAttribute('aria-label',label);swatch.dataset.color=color;swatches.append(swatch);
    }
    function refresh(){
      for(const field of custom.querySelectorAll('fieldset'))field.hidden=field.dataset.field!=='accent'&&draft.mode!=='custom';
      for(const button of swatches.children){
        const selected=button.dataset.color===draft.accent;
        button.textContent=selected?'✓':'';button.setAttribute('aria-pressed',String(selected));
      }
      applyTokens(preview,palette(draft));
      apply(draft);
    }
    refreshPreview=refresh;
    select.onchange=()=>{draft.mode=select.value;refresh();};
    for(const [field,label] of [['background','Фон'],['button','Кнопки'],['accent','Акцент и активные элементы']]){
      const group=text('fieldset','','paletteField');group.dataset.field=field;
      const picker=document.createElement('input'),input=document.createElement('input');
      picker.type='color';picker.value=draft[field];picker.setAttribute('aria-label',label);
      input.value=draft[field];input.maxLength=7;input.spellcheck=false;input.setAttribute('aria-label',label+' HEX');
      function update(value){
        draft[field]=value.toLowerCase();picker.value=draft[field];input.value=draft[field];input.removeAttribute('aria-invalid');refresh();
      }
      if(field==='accent')selectAccent=update;
      picker.oninput=()=>update(picker.value);
      input.oninput=()=>{const value=input.value.startsWith('#')?input.value:'#'+input.value;
        if(hex(value))update(value);else input.setAttribute('aria-invalid','true');};
      group.append(text('legend',label),picker,input);custom.append(group);
    }
    const save=action('Сохранить оформление',()=>{
      if([...custom.querySelectorAll('[aria-invalid=true]')].some(input=>!input.closest('fieldset').hidden)){$('themeStatus').textContent='Введите HEX в формате #RRGGBB.';return;}
      settings={...draft};localStorage.setItem(key,JSON.stringify(settings));apply();window.LibraryPlus?.scheduleBackup();
      $('themeStatus').textContent='Оформление сохранено.';
    },'suitePrimary');
    const reset=action('Сбросить оформление',()=>{
      settings={...defaults};localStorage.removeItem(key);apply();render();window.LibraryPlus?.scheduleBackup();
      $('themeStatus').textContent='Восстановлено графитовое оформление.';
    },'suiteButton');
    const status=text('p','','note');status.id='themeStatus';status.setAttribute('role','status');
    function presentation(label,field,choices){
      const row=text('label','','readerOption'),input=document.createElement('select');
      for(const [id,name] of choices)input.add(new Option(name,id));
      input.value=draft[field];input.setAttribute('aria-label',label);
      input.onchange=()=>{draft[field]=field==='text'?Number(input.value):input.value;refresh();};
      row.append(text('span',label),input);return row;
    }
    const haptic=text('label','','readerOption'),hapticInput=document.createElement('input');
    hapticInput.type='checkbox';hapticInput.checked=draft.haptic;
    hapticInput.onchange=()=>{draft.haptic=hapticInput.checked;if(draft.haptic)window.App?.tapFeedback?.();};
    haptic.append(text('span','Тактильный отклик'),hapticInput);
    form.append(text('p','Тема','fieldLabel'),select,preview,swatches,custom,
      presentation('Размер текста','text',[90,100,110,120,130].map(n=>[n,n+'%'])),
      presentation('Размер обложек','cover',[['small','Маленькие'],['normal','Средние'],['large','Большие']]),
      presentation('Плотность','density',[['comfort','Комфортно'],['compact','Компактно']]),haptic,save,reset,status);body.append(form);
    refresh();
  }
  $('theme').onclick=()=>{show('appearance');render();};
  system.addEventListener('change',()=>{
    if(screen==='appearance')refreshPreview?.();
    else if(['system','material'].includes(settings.mode))apply();
  });
  apply();
  window.Appearance={apply,contrast,palette,haptic:()=>settings.haptic};
  return window.Appearance;
})();
