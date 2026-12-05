'use strict';

const ReaderPlus=(()=>{
  const key='mangaReaderSettingsV1';
  const base={mode:'vertical',direction:'ltr',crop:false,brightness:-1,zoom:100,auto:true,wake:false,taps:'panels'};
  let config={...base};
  try{config={...base,...JSON.parse(localStorage.getItem(key)||'{}')};}catch{}
  const reader=$('reader'),pages=$('strip');
  let frame=0;
  const horizontal=()=>config.mode==='horizontal';
  const point=()=>{
    if(!horizontal())return document.elementFromPoint(innerWidth/2,readerTop())?.closest('.page');
    const box=pages.getBoundingClientRect();
    return document.elementFromPoint(box.left+box.width/2,box.top+box.height/2)?.closest('.page');
  };
  function apply(){
    reader.dataset.layout=config.mode;
    reader.dataset.direction=config.direction;
    reader.style.setProperty('--reading-zoom',String(config.zoom/100));
    if(screen==='reader')window.App?.readerOptions?.(Number(config.brightness),!!config.wake);
    else window.App?.readerOptions?.(-1,false);
  }
  function change(field,value){
    const focus=point();
    config[field]=value;
    localStorage.setItem(key,JSON.stringify(config));
    window.LibraryPlus?.scheduleBackup();
    apply();
    if(focus)requestAnimationFrame(()=>focus.scrollIntoView({block:'nearest',inline:'center'}));
    if(field==='crop')for(const page of pages.querySelectorAll('.page.loaded')){
      const img=page.querySelector('img');if(img)prepare(page,img);
    }
  }
  function control(label,element){
    const row=text('label','','readerOption');
    row.append(text('span',label),element);element.setAttribute('aria-label',label);
    return row;
  }
  function select(label,field,options){
    const input=document.createElement('select');
    for(const [id,title] of options)input.add(new Option(title,id));
    input.value=String(config[field]);input.onchange=()=>change(field,input.value);
    return control(label,input);
  }
  function flag(label,field){
    const input=document.createElement('input');input.type='checkbox';input.checked=!!config[field];
    input.onchange=()=>change(field,input.checked);return control(label,input);
  }
  function range(label,field,min,max,step){
    const input=document.createElement('input'),value=text('small','','note');
    input.type='range';input.min=min;input.max=max;input.step=step;input.value=config[field];
    const row=control(label,input);row.append(value);
    function showValue(){value.textContent=field==='brightness'&&Number(input.value)<0?'Системная':input.value+'%';}
    input.oninput=()=>{showValue();change(field,Number(input.value));};showValue();return row;
  }
  function options(){
    openInfo('Настройки чтения',box=>{
      box.append(select('Режим','mode',[['vertical','Вертикальный'],['horizontal','Горизонтальный'],['webtoon','Вебтун']]),
        select('Направление страниц','direction',[['ltr','Слева направо'],['rtl','Справа налево']]),
        select('Зоны касания','taps',[['panels','Любое касание скрывает панели'],['edges','Края листают · центр скрывает панели'],['reverse','Края листают в обратном порядке']]),
        range('Яркость','brightness',-1,100,1),range('Масштаб','zoom',75,200,5),
        flag('Обрезать белые поля','crop'),flag('Автоматически открывать следующую главу','auto'),
        flag('Не выключать экран при чтении','wake'));
      const owner=selected,current=owner?.rows[currentIndex];
      if(current){
        const completed=ReadingStats.isRead(owner.t,current,owner.s.name);
        const mark=action(completed?'Глава отмечена прочитанной':'Отметить главу прочитанной',()=>{
          ReadingStats.markDone(owner.t,current,owner.s.name,'manual');
          mark.disabled=true;mark.textContent='Глава отмечена прочитанной';
        },'suiteButton');
        mark.disabled=completed;
        box.append(mark);
      }
      box.append(text('p','Касание страницы скрывает панели. В горизонтальном режиме листайте в выбранную сторону.','note'));
    });
  }
  function prepare(box,img){
    for(const key of ['--crop-top','--crop-right','--crop-bottom','--crop-left'])box.style.removeProperty(key);
    for(const key of ['--crop-aspect','--crop-width','--crop-shift-x','--crop-shift-y'])box.style.removeProperty(key);
    box.classList.remove('cropped-page');
    if(!config.crop||img.naturalWidth<30||img.naturalHeight<30)return;
    try{
      const dim=96,canvas=document.createElement('canvas');canvas.width=canvas.height=dim;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.drawImage(img,0,0,dim,dim);
      const data=ctx.getImageData(0,0,dim,dim).data;
      const isWhite=(x,y)=>{const i=(y*dim+x)*4;return data[i+3]<8||Math.min(data[i],data[i+1],data[i+2])>=248;};
      function line(j,axis){
        let dark=0;
        for(let i=0;i<dim;i++)if(!(axis==='x'?isWhite(j,i):isWhite(i,j))&&++dark>1)return false;
        return true;
      }
      function scan(axis,reverse){
        let count=0;
        for(;count<Math.floor(dim*.18);count++)if(!line(reverse?dim-1-count:count,axis))break;
        return Math.max(0,count-2)*100/dim;
      }
      const sides=[['top',scan('y',false)],['right',scan('x',true)],['bottom',scan('y',true)],['left',scan('x',false)]];
      if(!sides.some(([,n])=>n>=2))return;
      for(const [key,n] of sides)box.style.setProperty('--crop-'+key,n+'%');
      const [top,right,bottom,left]=sides.map(([,n])=>n/100),w=1-left-right,h=1-top-bottom;
      box.style.setProperty('--crop-aspect',String((img.naturalWidth*w)/(img.naturalHeight*h)));
      box.style.setProperty('--crop-width',100/w+'%');
      box.style.setProperty('--crop-shift-x',100*left/w+'%');
      box.style.setProperty('--crop-shift-y',100*top/h+'%');
      box.classList.add('cropped-page');
    }catch{}
  }
  function changed(id){
    if(id==='reader'){apply();pages.scrollLeft=0;}
    else window.App?.readerOptions?.(-1,false);
  }
  function autoCheck(){
    if(!config.auto||document.hidden)return false;
    if(horizontal()){
      const n=point();
      if(n&&Number(n.dataset.i)===next-1&&Number(n.dataset.page)>=Number(n.dataset.total)-1)appendChapter();
      return false;
    }
    return true;
  }
  function checkFrame(){
    frame=0;
    followScroll();queueSave();checkNext();
  }
  pages.addEventListener('scroll',()=>{if(horizontal()&&!frame)frame=requestAnimationFrame(checkFrame);},{passive:true});
  $('readerOptions').onclick=options;
  document.addEventListener('keydown',e=>{
    if(screen!=='reader'||$('infoDialog').open)return;
    if(e.key==='Escape'){setReadingMode(false);return;}
    if(!horizontal()||!['ArrowLeft','ArrowRight'].includes(e.key))return;
    e.preventDefault();
    pages.scrollBy({left:(e.key==='ArrowRight'?1:-1)*pages.clientWidth,behavior:'smooth'});
  });
  function tap(x){
    if(config.taps==='panels'||x>innerWidth*.26&&x<innerWidth*.74)return false;
    const sign=(x<innerWidth/2?-1:1)*(config.taps==='reverse'?-1:1);
    if(horizontal())pages.scrollBy({left:sign*pages.clientWidth,behavior:'smooth'});
    else window.scrollBy({top:sign*innerHeight*.8,behavior:'smooth'});
    return true;
  }
  return {horizontal,point,changed,prepare,autoCheck,tap,position:()=>horizontal()?pages.scrollLeft:scrollY};
})();
window.ReaderPlus=ReaderPlus;
