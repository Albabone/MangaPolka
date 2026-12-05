// Open the site's own sign-in control. Credentials stay in the site's form.
(()=>{
  const visible=el=>el.getClientRects().length>0&&getComputedStyle(el).visibility==='visible';
  let openedMenu=false;
  function openForm(){
    if([...document.querySelectorAll('input[type=password],input[autocomplete=username]')].some(visible))return true;
    const controls=[...document.querySelectorAll('a,button,[role=button]')];
    const trigger=controls.find(el=>visible(el)&&!el.closest('form')&&
      [el.textContent,el.getAttribute('aria-label'),el.title].some(label=>
        /^(?:войти|вход|войти на сайт|авторизация|sign in|log in)$/i.test((label||'').trim())));
    const menu=location.hostname==='acomics.ru'&&document.querySelector('.toggle-user-menu');
    if(trigger){trigger.click();return true;}
    if(menu&&visible(menu)){menu.click();return true;}
    if(!openedMenu&&location.hostname==='mangatl.app'){
      const toggle=[...document.querySelectorAll('button[aria-label="Меню"][aria-expanded="false"]')].find(visible);
      if(toggle){openedMenu=true;toggle.click();}
    }
    return false;
  }
  if(openForm())return;
  const observer=new MutationObserver(()=>{if(openForm())observer.disconnect();});
  observer.observe(document.documentElement,{childList:true,subtree:true});
  setTimeout(()=>observer.disconnect(),7000);
})();
