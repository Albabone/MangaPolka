package ru.shelf.reader;
import android.app.Activity;
import android.os.Bundle;
import android.webkit.*;
import android.net.http.HttpResponseCache;
import android.net.Uri;
import java.io.*;
import java.net.*;
import java.util.concurrent.*;
import java.util.*;
import org.json.JSONObject;

public class Reader extends Activity {
    private final ExecutorService releaseWorker=Executors.newSingleThreadExecutor();
    private final java.util.concurrent.atomic.AtomicBoolean releaseBusy=new java.util.concurrent.atomic.AtomicBoolean();
    private OfflineStore offline;
    static final String ORIGIN="https://reader.invalid/";
    private final ExecutorService workers=Executors.newSingleThreadExecutor();
    private final ThreadPoolExecutor catalogWorkers=new ThreadPoolExecutor(6,6,0,TimeUnit.MILLISECONDS,new ArrayBlockingQueue<>(48));
    private final ConcurrentMap<Integer,FutureTask<Void>> catalogJobs=new ConcurrentHashMap<>();
    WebView web;
    private String insetScript="";
    private void sendInsets(){
        if(web!=null&&!insetScript.isEmpty())web.evaluateJavascript(insetScript,null);
    }
    android.widget.LinearLayout sitePanel;
    WebView siteView;
    private Runnable siteLoadDeadline;
    final Map<String,String> imageErrors=Collections.synchronizedMap(new LinkedHashMap<String,String>(){
        protected boolean removeEldestEntry(Map.Entry<String,String> entry){return size()>100;}
    });
    public void onCreate(Bundle state) {
        super.onCreate(state);
        final android.webkit.CookieManager siteCookies=android.webkit.CookieManager.getInstance();
        siteCookies.setAcceptCookie(true);
        CookieHandler.setDefault(new java.net.CookieManager(null,CookiePolicy.ACCEPT_ORIGINAL_SERVER){
            boolean shared(URI uri){
                String host=uri.getHost();
                return "https".equals(uri.getScheme()) && host!=null && host.matches("(?i)(?:[a-z0-9-]+\\.)*(?:selfmanga\\.live|readmanga\\.live|mintmanga\\.one|desu\\.uno|desu\\.me|readmanga\\.me|lib\\.social|remanga\\.org|recomics\\.org|mangalib\\.me|mangalib\\.org|cdnlibs\\.org|mangapoisk\\.me|mangatl\\.app|acomics\\.ru|mangolite\\.org|manga-shi\\.org)");
            }
            @Override public Map<String,List<String>> get(URI uri,Map<String,List<String>> headers)throws IOException{
                if(!shared(uri))return super.get(uri,headers);
                String value=siteCookies.getCookie(uri.toString());
                return value==null?Collections.emptyMap():Collections.singletonMap("Cookie",Collections.singletonList(value));
            }
            @Override public void put(URI uri,Map<String,List<String>> headers)throws IOException{
                if(!shared(uri)){super.put(uri,headers);return;}
                for(Map.Entry<String,List<String>> h:headers.entrySet())
                    if("Set-Cookie".equalsIgnoreCase(h.getKey()))
                        for(String value:h.getValue())siteCookies.setCookie(uri.toString(),value);
            }
        });
        try { if(HttpResponseCache.getInstalled()==null) HttpResponseCache.install(new File(getCacheDir(),"network"),80L*1024*1024); }
        catch(IOException ignored){}
        web=new WebView(this);
        android.widget.FrameLayout host=new android.widget.FrameLayout(this);
        host.addView(web);
        if(android.os.Build.VERSION.SDK_INT>=30)getWindow().setDecorFitsSystemWindows(false);
        else getWindow().getDecorView().setSystemUiVisibility(
            android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE|android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN|
            android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        getWindow().setStatusBarColor(android.graphics.Color.TRANSPARENT);
        getWindow().setNavigationBarColor(android.graphics.Color.TRANSPARENT);
        if(android.os.Build.VERSION.SDK_INT>=29)getWindow().setNavigationBarContrastEnforced(false);
        host.setOnApplyWindowInsetsListener((v,i)->{
            int top=i.getSystemWindowInsetTop(),bottom=i.getSystemWindowInsetBottom();
            int left=i.getSystemWindowInsetLeft(),right=i.getSystemWindowInsetRight();
            if(android.os.Build.VERSION.SDK_INT>=30){
                android.graphics.Insets bars=i.getInsetsIgnoringVisibility(android.view.WindowInsets.Type.systemBars()|android.view.WindowInsets.Type.displayCutout());
                top=bars.top;bottom=bars.bottom;left=bars.left;right=bars.right;
            }
            float density=getResources().getDisplayMetrics().density;
            insetScript="window.nativeInsets?.("+(top/density)+","+(right/density)+","+(bottom/density)+","+(left/density)+")";
            sendInsets();
            return i;
        });
        setContentView(host);
        web.getSettings().setTextZoom(Math.round(getResources().getConfiguration().fontScale*100));
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setAllowContentAccess(false);
        web.addJavascriptInterface(new Bridge(),"App");
        web.setWebViewClient(new WebViewClient(){
            public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return true;}
            @Override public void onPageFinished(WebView v,String url){sendInsets();if(!appReady){appReady=true;receiveShare(getIntent());}}
            public WebResourceResponse shouldInterceptRequest(WebView v,WebResourceRequest r){
                try {
                    if(!r.getUrl().toString().startsWith(ORIGIN))throw new IOException();
                    String p=r.getUrl().getPath();
                    if("/offline".equals(p))return offline.image(r.getUrl().getQueryParameter("id"),r.getUrl().getQueryParameter("image"));
                    if("/page".equals(p)){
                        boolean cover="1".equals(r.getUrl().getQueryParameter("cover"));
                        File cached=cover?coverFile(r.getUrl().getQueryParameter("u"),r.getUrl().getQueryParameter("ref")):null;
                        WebResourceResponse ready=cached==null||"1".equals(r.getUrl().getQueryParameter("retry"))?null:readCover(cached);
                        if(ready!=null)return ready;
                        HttpURLConnection c=connect(r.getUrl().getQueryParameter("u"),r.getUrl().getQueryParameter("ref"),"");
                        if(cover&&c.getURL().getPath().matches("(?i).*/(?:404(?:[-_][^/]*)?|no[-_]?(?:cover|image)|placeholder|default[-_]?cover|deleted)(?:\\.[^/]*)?")){
                            c.disconnect();throw new IOException("Сайт вернул обложку-заглушку");
                        }
                        String mime=c.getContentType();
                        BufferedInputStream stream;
                        try{stream=new BufferedInputStream(c.getInputStream());}
                        catch(IOException error){c.disconnect();throw error;}
                        if(mime==null||!mime.toLowerCase(Locale.ROOT).startsWith("image/")){
                            stream.mark(32);
                            byte[] hdr=new byte[16];
                            int length=new DataInputStream(stream).read(hdr);
                            stream.reset();
                            String detected=URLConnection.guessContentTypeFromStream(stream);
                            if(length>=12 && hdr[0]=='R' && hdr[1]=='I' && hdr[8]=='W' && hdr[9]=='E' && hdr[10]=='B' && hdr[11]=='P')detected="image/webp";
                            if(length>=12 && hdr[4]=='f' && hdr[5]=='t' && hdr[6]=='y' && hdr[7]=='p' && hdr[8]=='a' && hdr[9]=='v')detected="image/avif";
                            if(detected==null||!detected.startsWith("image/")){stream.close();c.disconnect();throw new IOException("Сайт вернул "+(mime==null?"ответ без картинки":mime));}
                            mime=detected;
                        }
                        if(cached!=null&&c.getContentLengthLong()<=2*1024*1024)
                            return cacheCover(cached,mime.split(";")[0],stream,c);
                        return new WebResourceResponse(mime.split(";")[0],null,new FilterInputStream(stream){
                            public void close()throws IOException{try{super.close();}finally{c.disconnect();}}
                        });
                    }
                    if("/chief-reader.webp".equals(p))
                        return new WebResourceResponse("image/webp",null,getAssets().open("chief-reader.webp"));
                    if(!p.matches("/(index\\.html|ui\\.js|sources\\.js|adapter-(?:mangalib|remanga|readmanga|mangolite|acomics|mangatl|desu|mangashi|mangahub|mangapoisk)\\.js|catalog\\.js|appearance\\.js|statistics\\.js|personal\\.js|open-sources\\.js|multi-source\\.js|unified-chapters\\.js|reader-plus\\.js|library-plus\\.js|search-plus\\.js|discovery-index\\.js|tag-dictionary\\.js|link-import\\.js|github-integration\\.js|experience\\.js|experience\\.css|style\\.css)"))throw new IOException();
                    return new WebResourceResponse(p.endsWith("js")?"application/javascript":p.endsWith("css")?"text/css":"text/html","utf-8",getAssets().open(p.substring(1)));
                }catch(Exception ex){
                    String target=r.getUrl().getQueryParameter("u");
                    if(target!=null)imageErrors.put(target,ex.getMessage()==null?"Ошибка сети":ex.getMessage());
                    return new WebResourceResponse("text/plain","utf-8",502,"Unavailable",Collections.singletonMap("Cache-Control","no-store"),new ByteArrayInputStream(new byte[0]));
                }
            }
        });
        offline=new OfflineStore(this);
        web.loadUrl(ORIGIN+"index.html");
    }
    private static final long COVER_LIFETIME=7L*24*60*60*1000;
    private static final int EXPORT_STATS=241,IMPORT_STATS=242,EXPORT_LIBRARY=243,IMPORT_LIBRARY=244,IMPORT_ARCHIVES=245,STATS_LIMIT=12_000_000;
    private String pendingStatsExport,pendingLibraryExport;

    private File coverFile(String url,String ref){
        if(url==null)return null;
        File dir=new File(getCacheDir(),"covers");
        if(!dir.isDirectory()&&!dir.mkdirs())return null;
        String key=java.util.UUID.nameUUIDFromBytes((url+"\n"+ref).getBytes(java.nio.charset.StandardCharsets.UTF_8)).toString();
        return new File(dir,key+".cover");
    }
    private WebResourceResponse readCover(File file){
        if(!file.isFile()||System.currentTimeMillis()-file.lastModified()>COVER_LIFETIME)return null;
        try{
            DataInputStream in=new DataInputStream(new BufferedInputStream(new FileInputStream(file)));
            try{return new WebResourceResponse(in.readUTF(),null,in);}
            catch(IOException e){in.close();return null;}
        }catch(IOException ignored){return null;}
    }
    private WebResourceResponse cacheCover(File file,String mime,InputStream input,HttpURLConnection connection)throws IOException{
        ByteArrayOutputStream body=new ByteArrayOutputStream();
        try{
            byte[] buffer=new byte[8192];
            for(int n;(n=input.read(buffer))!=-1;){
                body.write(buffer,0,n);
                if(body.size()>2*1024*1024){
                    InputStream all=new SequenceInputStream(new ByteArrayInputStream(body.toByteArray()),input);
                    return new WebResourceResponse(mime,null,new FilterInputStream(all){
                        public void close()throws IOException{try{super.close();}finally{connection.disconnect();}}
                    });
                }
            }
        }catch(IOException e){try{input.close();}finally{connection.disconnect();}throw e;}
        try{input.close();}finally{connection.disconnect();}
        byte[] bytes=body.toByteArray();
        android.graphics.BitmapFactory.Options dimensions=new android.graphics.BitmapFactory.Options();
        dimensions.inJustDecodeBounds=true;
        android.graphics.BitmapFactory.decodeByteArray(bytes,0,bytes.length,dimensions);
        if(dimensions.outWidth>=32&&dimensions.outHeight>=32){
            File temporary=null;
            try{
                temporary=File.createTempFile("cover-", ".tmp",file.getParentFile());
                try(DataOutputStream out=new DataOutputStream(new FileOutputStream(temporary))){
                    out.writeUTF(mime);out.write(bytes);
                }
                temporary.renameTo(file);trimCovers(file.getParentFile());
            }catch(IOException ignored){}finally{if(temporary!=null)temporary.delete();}
        }
        return new WebResourceResponse(mime,null,new ByteArrayInputStream(bytes));
    }
    private synchronized void trimCovers(File dir){
        File[] files=dir.listFiles((folder,name)->name.endsWith(".cover"));
        if(files==null)return;
        Arrays.sort(files,Comparator.comparingLong(File::lastModified).reversed());
        long size=0,now=System.currentTimeMillis();
        for(File file:files){
            size+=file.length();
            if(size>24L*1024*1024||now-file.lastModified()>COVER_LIFETIME)file.delete();
        }
    }

    static class HttpFailure extends IOException{
        final String detail;
        HttpFailure(int code,String detail){super("HTTP "+code);this.detail=detail;}
    }
    private String apiAgent(){
        try{return "MangaShelf/"+getPackageManager().getPackageInfo(getPackageName(),0).versionName+" (Android)";}
        catch(android.content.pm.PackageManager.NameNotFoundException e){return "MangaShelf (Android)";}
    }
    HttpURLConnection connect(String target,String ref,String site)throws IOException{
        return connect(target,ref,site,null,null);
    }
    HttpURLConnection connect(String target,String ref,String site,String range,String validator)throws IOException{
        URL url=new URL(target);
        for(int hop=0;hop<5;hop++){
            if("kindle-volume".equals(site)&&!"share.kindlemanga.ru".equalsIgnoreCase(url.getHost()))
                throw new IOException("Ссылка на том перенаправила на другой сайт.");
            if("readmanga-public".equals(site)&&!"readmanga.me".equalsIgnoreCase(url.getHost()))
                throw new IOException("ReadManga перенаправил на другой домен");
            if(!"https".equals(url.getProtocol())||url.getUserInfo()!=null||(url.getPort()!=-1&&url.getPort()!=443))throw new IOException("Неподдерживаемый адрес");
            for(InetAddress a:InetAddress.getAllByName(url.getHost()))
                if(a.isAnyLocalAddress()||a.isLoopbackAddress()||a.isLinkLocalAddress()||a.isSiteLocalAddress()||a.isMulticastAddress())throw new IOException("Локальный адрес");
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false); c.setConnectTimeout(7000); c.setReadTimeout(11000);
            String remoteHost=url.getHost().toLowerCase(Locale.ROOT);
            boolean publicApi=remoteHost.equals("api.mangadex.org")||remoteHost.equals("kitsu.app")&&url.getPath().startsWith("/api/");
            c.setRequestProperty("User-Agent",publicApi?apiAgent():"Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36");
            if(publicApi)c.setRequestProperty("Accept",remoteHost.equals("kitsu.app")?"application/vnd.api+json":"application/json");
            if(ref!=null&&ref.startsWith("https://"))c.setRequestProperty("Referer",ref);
            if("1".equals(site))c.setRequestProperty("Site-Id",site);
            if(range!=null){
                c.setRequestProperty("Accept-Encoding","identity");
                c.setRequestProperty("Range",range);
                if(validator!=null)c.setRequestProperty("If-Range",validator);
            }
            int code=c.getResponseCode();
            if(code>=300&&code<400&&c.getHeaderField("Location")!=null){url=new URL(url,c.getHeaderField("Location"));c.disconnect();continue;}
            if(code<200||code>=300){
                String detail="";
                try(InputStream stream=c.getErrorStream()){
                    if(stream!=null){
                        byte[] buf=new byte[2048];ByteArrayOutputStream out=new ByteArrayOutputStream();
                        while(out.size()<65536){int n=stream.read(buf);if(n<0)break;out.write(buf,0,n);}
                        detail=out.toString("UTF-8");
                    }
                }catch(IOException ignored){}finally{c.disconnect();}
                throw new HttpFailure(code,detail);
            }
            return c;
        }
        throw new IOException("Слишком много перенаправлений");
    }
    public class Bridge{
        @JavascriptInterface public void readerOptions(int brightness,boolean keepScreen){
            runOnUiThread(()->{
                android.view.WindowManager.LayoutParams params=getWindow().getAttributes();
                params.screenBrightness=brightness<0?-1f:Math.max(.04f,Math.min(1f,brightness/100f));
                getWindow().setAttributes(params);
                if(keepScreen)getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            });
        }
        @JavascriptInterface public String diagnosticInfo(){
            org.json.JSONObject info=new org.json.JSONObject();
            try{
                info.put("version",getPackageManager().getPackageInfo(getPackageName(),0).versionName);
                HttpResponseCache cache=HttpResponseCache.getInstalled();
                if(cache!=null)info.put("httpBytes",cache.size());
            }catch(Exception ignored){}
            return info.toString();
        }
        @JavascriptInterface public String releaseRepository(){
            String repo=ReleaseClient.prefs(Reader.this).getString("repo","");
            if(!repo.isEmpty())return repo;
            try(java.util.Scanner in=new java.util.Scanner(getAssets().open("release-repo.txt"),"UTF-8")){
                return in.hasNextLine()?in.nextLine().trim():"";
            }catch(IOException ignored){return "";}
        }
        @JavascriptInterface public String catalogRepository(){
            try(java.util.Scanner in=new java.util.Scanner(getAssets().open("catalog-repo.txt"),"UTF-8")){
                return in.hasNextLine()?in.nextLine().trim():"";
            }catch(IOException ignored){return "";}
        }
        @JavascriptInterface public String cachedRelease(){
            return ReleaseClient.cached(Reader.this);
        }
        @JavascriptInterface public boolean useReleaseRepository(String repo){
            if(!ReleaseClient.repository(repo))return false;
            android.content.SharedPreferences prefs=ReleaseClient.prefs(Reader.this);
            if(!repo.equals(prefs.getString("repo","")))prefs.edit().putString("repo",repo).remove("latest").remove("attempt").apply();
            ReleaseCheckJob.schedule(Reader.this);
            return true;
        }
        @JavascriptInterface public void checkRelease(boolean force){
            android.content.SharedPreferences state=ReleaseClient.prefs(Reader.this);
            String repo=state.getString("repo","");
            if(!ReleaseClient.repository(repo)){releaseEvent("error","Укажите публичный репозиторий GitHub.");return;}
            if(!force&&System.currentTimeMillis()-state.getLong("attempt",0)<ReleaseClient.DAY)return;
            if(!releaseBusy.compareAndSet(false,true)){if(force)releaseEvent("busy","Проверка уже запущена.");return;}
            releaseWorker.execute(()->{
                try{
                    JSONObject checked=ReleaseClient.check(Reader.this,repo);
                    if(repo.equals(state.getString("repo",""))){
                        state.edit().putString("latest",checked.toString()).apply();
                        releaseEvent("checked",checked.toString());
                    }
                }catch(Exception e){if(force)releaseEvent("error",releaseError(e));}
                finally{releaseBusy.set(false);}
            });
        }
        @JavascriptInterface public void installRelease(){
            runOnUiThread(()->{
                if(!getPackageManager().canRequestPackageInstalls()){
                    try{
                        startActivity(new android.content.Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                            Uri.parse("package:"+getPackageName())));
                        releaseEvent("permission","Разрешите установку для МангаПолки и снова нажмите «Скачать и установить».");
                    }catch(RuntimeException e){releaseEvent("error","Не удалось открыть разрешение на установку.");}
                    return;
                }
                if(!releaseBusy.compareAndSet(false,true)){releaseEvent("busy","Уже выполняется проверка или загрузка.");return;}
                releaseWorker.execute(()->{
                    try{
                        android.content.SharedPreferences prefs=ReleaseClient.prefs(Reader.this);
                        String repo=prefs.getString("repo","");
                        JSONObject update=new JSONObject(ReleaseClient.cached(Reader.this));
                        if(!repo.equals(update.optString("repo"))||!update.optBoolean("available"))
                            throw new IOException("Сначала проверьте наличие обновления.");
                        releaseEvent("busy","Загружаем APK и проверяем подпись…");
                        ReleaseClient.download(Reader.this,update);
                        runOnUiThread(()->launchUpdateInstaller());
                    }catch(Exception e){releaseEvent("error",releaseError(e));}
                    finally{releaseBusy.set(false);}
                });
            });
        }
        @JavascriptInterface public String offlineList(){return offline.list();}
        @JavascriptInterface public boolean wifiConnected(){return offline.wifi();}
        @JavascriptInterface public void offlineDownload(String id,String url,String title,boolean wifi){offline.download(id,url,title,wifi);}
        @JavascriptInterface public void offlinePause(String id){offline.pause(id);}
        @JavascriptInterface public void offlineRemove(String id){offline.remove(id);}
        @JavascriptInterface public void importKindleVolume(String url,String title){
            if(url==null||title==null||title.length()>160)return;
            offline.importKindleVolume(url,title);
            runOnUiThread(()->web.evaluateJavascript("document.getElementById('downloadsToggle')?.click()",null));
        }
        @JavascriptInterface public void offlinePick(){
            runOnUiThread(()->{
                android.content.Intent intent=new android.content.Intent(android.content.Intent.ACTION_OPEN_DOCUMENT);
                intent.setType("*/*");intent.addCategory(android.content.Intent.CATEGORY_OPENABLE);
                intent.putExtra(android.content.Intent.EXTRA_ALLOW_MULTIPLE,true);
                try{startActivityForResult(intent,IMPORT_ARCHIVES);}catch(android.content.ActivityNotFoundException ignored){}
            });
        }
        @JavascriptInterface public boolean backupLibrary(String data){
            if(data==null)return false;
            byte[] bytes=data.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if(bytes.length>STATS_LIMIT)return false;
            synchronized(Reader.this){
                android.util.AtomicFile current=new android.util.AtomicFile(new File(getFilesDir(),"library-backup.json"));
                android.util.AtomicFile previous=new android.util.AtomicFile(new File(getFilesDir(),"library-backup-previous.json"));
                byte[] old=null;
                try{old=current.readFully();}catch(IOException ignored){}
                if(Arrays.equals(bytes,old))return true;
                if(old!=null&&!writeBackup(previous,old))return false;
                return writeBackup(current,bytes);
            }
        }
        private boolean writeBackup(android.util.AtomicFile file,byte[] bytes){
            FileOutputStream out=null;
            try{out=file.startWrite();out.write(bytes);file.finishWrite(out);return true;}
            catch(IOException e){file.failWrite(out);return false;}
        }
        @JavascriptInterface public String readLibraryBackup(){return readBackup("library-backup.json");}
        @JavascriptInterface public String readPreviousLibraryBackup(){return readBackup("library-backup-previous.json");}
        private String readBackup(String name){
            synchronized(Reader.this){
                try{
                    byte[] bytes=new android.util.AtomicFile(new File(getFilesDir(),name)).readFully();
                    return bytes.length<=STATS_LIMIT?new String(bytes,java.nio.charset.StandardCharsets.UTF_8):null;
                }catch(IOException ignored){return null;}
            }
        }
        @JavascriptInterface public void exportLibrary(String data){
            if(data==null||data.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>STATS_LIMIT){
                runOnUiThread(()->reportStats("libraryExportFinish","Файл библиотеки слишком большой."));return;
            }
            runOnUiThread(()->{pendingLibraryExport=data;openStatsPicker(android.content.Intent.ACTION_CREATE_DOCUMENT,EXPORT_LIBRARY);});
        }
        @JavascriptInterface public void importLibrary(){
            runOnUiThread(()->openStatsPicker(android.content.Intent.ACTION_OPEN_DOCUMENT,IMPORT_LIBRARY));
        }
        @JavascriptInterface public void chapterWatches(String works,int hours,boolean wifi){
            ChapterWatchJob.configure(Reader.this,works,hours,wifi);
        }
        @JavascriptInterface public void notifyPermission(){
            if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=android.content.pm.PackageManager.PERMISSION_GRANTED)
                runOnUiThread(()->requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"},246));
        }
        @JavascriptInterface public void notifyChapters(String text){
            if(text==null||text.length()>200)return;
            runOnUiThread(()->{
                if(android.os.Build.VERSION.SDK_INT>=33&&checkSelfPermission("android.permission.POST_NOTIFICATIONS")!=android.content.pm.PackageManager.PERMISSION_GRANTED)return;
                android.app.NotificationManager service=getSystemService(android.app.NotificationManager.class);
                if(service==null||!service.areNotificationsEnabled())return;
                service.createNotificationChannel(new android.app.NotificationChannel("updates","Новые главы",android.app.NotificationManager.IMPORTANCE_DEFAULT));
                android.content.Intent launch=new android.content.Intent(Reader.this,Reader.class);
                android.app.PendingIntent pending=android.app.PendingIntent.getActivity(Reader.this,0,launch,android.app.PendingIntent.FLAG_IMMUTABLE|android.app.PendingIntent.FLAG_UPDATE_CURRENT);
                service.notify(72,new android.app.Notification.Builder(Reader.this,"updates")
                    .setSmallIcon(android.R.drawable.ic_dialog_info).setContentTitle("МангаПолка · новые главы")
                    .setContentText(text).setContentIntent(pending).setAutoCancel(true).build());
            });
        }
        @JavascriptInterface public void shareYear(String png){
            if(png==null||png.length()>4_000_000||!png.startsWith("data:image/png;base64,"))return;
            workers.execute(()->{
                try{
                    byte[] data=android.util.Base64.decode(png.substring(22),android.util.Base64.DEFAULT);
                    if(data.length<8||(data[0]&255)!=137||data[1]!='P'||data[2]!='N'||data[3]!='G')return;
                    File folder=new File(getCacheDir(),"year-cards");folder.mkdirs();
                    File[] prior=folder.listFiles();
                    if(prior!=null)for(File file:prior)if(System.currentTimeMillis()-file.lastModified()>86400000L)file.delete();
                    File file=new File(folder,"manga-year-"+UUID.randomUUID()+".png");
                    try(OutputStream stream=new FileOutputStream(file)){stream.write(data);}
                    Uri uri=new Uri.Builder().scheme("content").authority(getPackageName()+".year").appendPath(file.getName()).build();
                    runOnUiThread(()->{
                        if(isDestroyed())return;
                        android.content.Intent send=new android.content.Intent(android.content.Intent.ACTION_SEND).setType("image/png")
                            .putExtra(android.content.Intent.EXTRA_STREAM,uri).addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
                        send.setClipData(android.content.ClipData.newRawUri("Мой год в манге",uri));
                        startActivity(android.content.Intent.createChooser(send,"Мой год в манге"));
                    });
                }catch(IOException|IllegalArgumentException ignored){}
            });
        }
        @JavascriptInterface public void readingMode(boolean hide){
            runOnUiThread(()->{
                if(android.os.Build.VERSION.SDK_INT>=30){
                    android.view.WindowInsetsController control=getWindow().getInsetsController();
                    if(control!=null){
                        control.setSystemBarsBehavior(android.view.WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
                        if(hide)control.hide(android.view.WindowInsets.Type.systemBars());
                        else control.show(android.view.WindowInsets.Type.systemBars());
                        return;
                    }
                }
                android.view.View decor=getWindow().getDecorView();
                int flags=android.view.View.SYSTEM_UI_FLAG_FULLSCREEN|android.view.View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|android.view.View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY;
                decor.setSystemUiVisibility(hide?decor.getSystemUiVisibility()|flags:decor.getSystemUiVisibility()&~flags);
            });
        }
        @JavascriptInterface public void tapFeedback(){
            runOnUiThread(()->web.performHapticFeedback(android.view.HapticFeedbackConstants.CLOCK_TICK));
        }
        @JavascriptInterface public String systemAccent(boolean dark){
            if(android.os.Build.VERSION.SDK_INT<31)return "";
            int color=getColor(dark?android.R.color.system_accent1_200:android.R.color.system_accent1_700);
            return String.format(Locale.ROOT,"#%06x",color&0xffffff);
        }
        @JavascriptInterface public void browserColors(String bg,String surface,String accent,String ink,String accentInk){
            try{
                int[] values={android.graphics.Color.parseColor(bg),android.graphics.Color.parseColor(surface),android.graphics.Color.parseColor(accent),
                    android.graphics.Color.parseColor(ink),android.graphics.Color.parseColor(accentInk)};
                runOnUiThread(()->{
                    siteBackground=values[0];siteSurface=values[1];siteAccent=values[2];
                    siteInk=values[3];siteAccentInk=values[4];
                });
            }catch(IllegalArgumentException ignored){}
        }
        @JavascriptInterface public void theme(boolean dark){
            appearance(dark?"#121916":"#f4f8f3",dark);
        }
        @JavascriptInterface public void appearance(String background,boolean dark){
            if(background==null||!background.matches("#[0-9a-fA-F]{6}"))return;
            runOnUiThread(()->{
                android.view.View decor=getWindow().getDecorView();
                int flags=android.view.View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|android.view.View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
                if(android.os.Build.VERSION.SDK_INT>=30&&getWindow().getInsetsController()!=null){
                    int bars=android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS|
                        android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
                    getWindow().getInsetsController().setSystemBarsAppearance(dark?0:bars,bars);
                }else decor.setSystemUiVisibility(dark?decor.getSystemUiVisibility()&~flags:decor.getSystemUiVisibility()|flags);
                darkTheme=dark;
                int color=android.graphics.Color.parseColor(background);
                web.setBackgroundColor(color);((android.view.View)web.getParent()).setBackgroundColor(color);
            });
        }
        @JavascriptInterface public String readReadingStats(){
            synchronized(Reader.this){
                try{
                    byte[] bytes=new android.util.AtomicFile(new File(getFilesDir(),"reading-statistics.json")).readFully();
                    return bytes.length<=STATS_LIMIT?new String(bytes,java.nio.charset.StandardCharsets.UTF_8):null;
                }catch(IOException e){return null;}
            }
        }
        @JavascriptInterface public boolean writeReadingStats(String contents){
            if(contents==null)return false;
            byte[] bytes=contents.getBytes(java.nio.charset.StandardCharsets.UTF_8);
            if(bytes.length>STATS_LIMIT)return false;
            synchronized(Reader.this){
                android.util.AtomicFile file=new android.util.AtomicFile(new File(getFilesDir(),"reading-statistics.json"));
                FileOutputStream out=null;
                try{
                    out=file.startWrite();out.write(bytes);file.finishWrite(out);return true;
                }catch(IOException e){file.failWrite(out);return false;}
            }
        }
        @JavascriptInterface public void exportReadingStats(String contents){
            if(contents==null)return;
            runOnUiThread(()->{
                if(contents.getBytes(java.nio.charset.StandardCharsets.UTF_8).length>STATS_LIMIT){
                    reportStats("statsExportFinish","Файл статистики слишком большой.");return;
                }
                pendingStatsExport=contents;
                openStatsPicker(android.content.Intent.ACTION_CREATE_DOCUMENT,EXPORT_STATS);
            });
        }
        @JavascriptInterface public void importReadingStats(){
            runOnUiThread(()->openStatsPicker(android.content.Intent.ACTION_OPEN_DOCUMENT,IMPORT_STATS));
        }
        private String profileUrl(){
            try(java.util.Scanner in=new java.util.Scanner(getAssets().open("chief-reader-url.txt"),"UTF-8")){
                String value=in.hasNextLine()?in.nextLine().trim():"";
                return value.matches("https://t\\.me/[A-Za-z0-9_]{5,32}")?value:"";
            }catch(IOException ignored){return "";}
        }
        @JavascriptInterface public boolean hasChiefReader(){return !profileUrl().isEmpty();}
        @JavascriptInterface public boolean hasChiefReaderPhoto(){
            try(InputStream ignored=getAssets().open("chief-reader.webp")){return true;}
            catch(IOException ignored){return false;}
        }
        @JavascriptInterface public void openChiefReader(){
            String url=profileUrl();
            if(url.isEmpty())return;
            runOnUiThread(()->{
                try{startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,Uri.parse(url)));}
                catch(android.content.ActivityNotFoundException e){showSite(url,false);}
            });
        }
        @JavascriptInterface public void openChapterSite(String address){
            Uri uri=Uri.parse(address);
            if(publicWebUri(uri))runOnUiThread(()->showSite(address,false,true));
        }
        @JavascriptInterface public void openSite(String address){openSiteView(address,false);}
        @JavascriptInterface public void openLogin(String address){openSiteView(address,true);}
        private void openSiteView(String address,boolean login){
            android.net.Uri uri=android.net.Uri.parse(address);
            if(!publicWebUri(uri))return;
            runOnUiThread(()->showSite(uri.toString(),login));
        }
        @JavascriptInterface public String imageError(String target){return imageErrors.get(target);}
        @JavascriptInterface public void cancelFetch(int id){
            FutureTask<Void> task=catalogJobs.remove(id);
            if(task!=null){catalogWorkers.remove(task);task.cancel(true);}
        }
        @JavascriptInterface public void fetch(int id,String url,String ref,String site){
            FutureTask<Void> task=new FutureTask<>(()->{
                String body="",resolved="",error="";
                try{
                    HttpURLConnection c=connect(url,ref,site);
                    try(BufferedInputStream raw=new BufferedInputStream(c.getInputStream());ByteArrayOutputStream out=new ByteArrayOutputStream()){
                        if("image-check".equals(site)){
                            byte[] prefix=new byte[512];int size=0;
                            while(size<prefix.length){int n=raw.read(prefix,size,prefix.length-size);if(n<0)break;size+=n;}
                            String mime=c.getContentType(),detected=URLConnection.guessContentTypeFromStream(new ByteArrayInputStream(prefix,0,size));
                            if(size==0||!((mime!=null&&mime.startsWith("image/"))||(detected!=null&&detected.startsWith("image/"))))
                                throw new IOException("Сайт не вернул изображение");
                        }else{
                        raw.mark(2);boolean gzip=raw.read()==31 && raw.read()==139;raw.reset();
                        InputStream in=gzip?new java.util.zip.GZIPInputStream(raw):raw;
                        byte[] buf=new byte[8192];int n;
                        while(!Thread.currentThread().isInterrupted()&&(n=in.read(buf))!=-1){
                            if(out.size()+n>8*1024*1024)throw new IOException("Большой ответ");
                            out.write(buf,0,n);
                        }
                        body=out.toString("UTF-8");resolved=c.getURL().toString();
                        }
                    }finally{c.disconnect();}
                }catch(Exception ex){error=ex.toString();if(ex instanceof HttpFailure)body=((HttpFailure)ex).detail;}
                final String content=body, location=resolved, failure=error;
                runOnUiThread(()->{
                    if(catalogJobs.remove(id)==null||isDestroyed())return;
                    for(int start=0;start<content.length();){
                        int end=Math.min(content.length(),start+32768);
                        if(end<content.length()&&Character.isHighSurrogate(content.charAt(end-1)))end--;
                        web.evaluateJavascript("replyPart("+id+","+JSONObject.quote(content.substring(start,end))+")",null);
                        start=end;
                    }
                    web.evaluateJavascript("reply("+id+",\"\","+JSONObject.quote(location)+","+JSONObject.quote(failure)+")",null);
                });
                return null;
            });
            catalogJobs.put(id,task);
            try{catalogWorkers.execute(task);}
            catch(RejectedExecutionException e){
                catalogJobs.remove(id,task);
                runOnUiThread(()->{
                    if(!isDestroyed())web.evaluateJavascript("reply("+id+",\"\",\"\",\"Очередь запросов заполнена\")",null);
                });
            }
        }
        @JavascriptInterface public void closeApp(){runOnUiThread(()->finish());}
    }
    private boolean darkTheme;
    private int siteBackground=0xff141418, siteSurface=0xff202026, siteAccent=0xff82b5ff;
    private int siteInk=0xfff5f5f5, siteAccentInk=0xff121212;
    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}

    private android.widget.Button siteAction(String label,boolean primary){
        android.widget.Button button=new android.widget.Button(this);
        button.setAllCaps(false);
        button.setText(label);
        button.setTextSize(14);
        button.setStateListAnimator(null);
        button.setMinWidth(0);
        button.setPadding(dp(8),dp(4),dp(8),dp(4));
        button.setTextColor(primary?siteAccentInk:siteInk);
        android.graphics.drawable.GradientDrawable shape=new android.graphics.drawable.GradientDrawable();
        shape.setColor(primary?siteAccent:siteSurface);
        shape.setCornerRadius(dp(12));
        button.setBackground(new android.graphics.drawable.RippleDrawable(android.content.res.ColorStateList.valueOf(android.graphics.Color.TRANSPARENT),shape,null));
        return button;
    }

    private static boolean publicWebUri(Uri uri){
        String host=uri.getHost();
        return "https".equals(uri.getScheme())&&host!=null&&uri.getUserInfo()==null&&uri.getPort()==-1
            &&host.contains(".")&&!host.matches("(?i)[0-9.]+|.*\\.(?:local|localhost|internal|test|invalid)");
    }

    void showSite(String url,boolean login){showSite(url,login,false);}
    void showSite(String url,boolean login,boolean chapter){
        if(sitePanel!=null)return;
        web.evaluateJavascript("window.statsExternal?.(true)",null);
        sitePanel=new android.widget.LinearLayout(this);
        sitePanel.setOrientation(android.widget.LinearLayout.VERTICAL);
        sitePanel.setBackgroundColor(siteBackground);
        sitePanel.setOnApplyWindowInsetsListener((v,i)->{v.setPadding(0,i.getSystemWindowInsetTop(),0,i.getSystemWindowInsetBottom());return i;});
        android.widget.LinearLayout bar=new android.widget.LinearLayout(this);
        bar.setPadding(dp(12),dp(6),dp(12),dp(8));
        android.widget.Button home=siteAction("На главную",false);
        home.setOnClickListener(v->{closeSite(false);web.evaluateJavascript("goHome()",null);});
        android.widget.Button back=siteAction(login?"Готово":"Вернуться",true);
        back.setOnClickListener(v->closeSite());
        android.widget.LinearLayout.LayoutParams left=new android.widget.LinearLayout.LayoutParams(0,-2,1);
        left.setMarginEnd(dp(8));
        home.setMinHeight(dp(48));
        back.setMinHeight(dp(48));
        bar.addView(home,left);
        bar.addView(back,new android.widget.LinearLayout.LayoutParams(0,-2,1));
        if(chapter){
            android.widget.Button alternate=siteAction("⇄",false);
            alternate.setContentDescription("Найти другой источник этой главы");
            alternate.setOnClickListener(v->{closeSite(false);web.evaluateJavascript("publisherChapterFailed()",null);});
            bar.addView(alternate,new android.widget.LinearLayout.LayoutParams(dp(48),dp(48)));
            android.widget.Button reload=siteAction("↻",false);
            reload.setContentDescription("Обновить страницу");
            reload.setOnClickListener(v->{if(siteView!=null)siteView.reload();});
            bar.addView(reload,new android.widget.LinearLayout.LayoutParams(dp(48),dp(48)));
        }
        sitePanel.addView(bar);
        android.widget.ProgressBar loading=new android.widget.ProgressBar(this,null,android.R.attr.progressBarStyleHorizontal);
        loading.setContentDescription("Загрузка страницы");
        loading.setIndeterminate(true);
        loading.setIndeterminateTintList(android.content.res.ColorStateList.valueOf(siteAccent));
        sitePanel.addView(loading,new android.widget.LinearLayout.LayoutParams(-1,dp(3)));
        android.widget.LinearLayout siteNotice=new android.widget.LinearLayout(this);
        siteNotice.setGravity(android.view.Gravity.CENTER_VERTICAL);
        siteNotice.setPadding(dp(12),0,dp(12),dp(6));
        android.widget.TextView siteMessage=new android.widget.TextView(this);
        siteMessage.setTextColor(siteInk);
        siteNotice.addView(siteMessage,new android.widget.LinearLayout.LayoutParams(0,-2,1));
        android.widget.Button retry=siteAction("Повторить",false);
        retry.setMinHeight(dp(48));siteNotice.addView(retry);
        siteNotice.setVisibility(android.view.View.GONE);
        sitePanel.addView(siteNotice);
        siteView=new WebView(this);
        siteView.getSettings().setJavaScriptEnabled(true);siteView.getSettings().setDomStorageEnabled(true);
        siteView.getSettings().setAllowContentAccess(false);siteView.getSettings().setAllowFileAccess(false);
        final WebView browser=siteView;
        browser.setWebViewClient(new WebViewClient(){
            boolean attempted=false;
            String address=url;
            final Runnable deadline=()->{
                if(siteView!=browser)return;
                browser.stopLoading();
                showError("Страница загружается слишком долго.");
            };
            private void showError(String message){
                if(siteView!=browser)return;
                browser.removeCallbacks(deadline);
                loading.setVisibility(android.view.View.GONE);
                siteMessage.setText(message);
                siteNotice.setVisibility(android.view.View.VISIBLE);
                retry.setOnClickListener(v->browser.loadUrl(address));
            }
            @Override public void onPageStarted(WebView v,String page,android.graphics.Bitmap icon){
                address=page;loading.setVisibility(android.view.View.VISIBLE);
                siteNotice.setVisibility(android.view.View.GONE);
                browser.removeCallbacks(deadline);
                siteLoadDeadline=deadline;
                browser.postDelayed(deadline,35000);
            }
            @Override public void onPageCommitVisible(WebView v,String page){
                if(page.equals(address)){browser.removeCallbacks(deadline);loading.setVisibility(android.view.View.GONE);}
            }
            @Override public void onPageFinished(WebView v,String page){
                if(page.equals(address)){browser.removeCallbacks(deadline);loading.setVisibility(android.view.View.GONE);}
                if(!login||attempted||!Uri.parse(url).getHost().equalsIgnoreCase(Uri.parse(page).getHost()))return;
                attempted=true;
                try(InputStream in=getAssets().open("login.js");java.util.Scanner scanner=new java.util.Scanner(in,"UTF-8")){
                    scanner.useDelimiter("\\A");if(scanner.hasNext())v.evaluateJavascript(scanner.next(),null);
                }catch(IOException ignored){}
            }
            @Override public void onReceivedError(WebView v,WebResourceRequest request,WebResourceError error){
                if(request.isForMainFrame())showError("Не удалось загрузить страницу. Проверьте подключение.");
            }
            @Override public void onReceivedHttpError(WebView v,WebResourceRequest request,WebResourceResponse error){
                if(request.isForMainFrame())showError("Источник вернул ошибку HTTP "+error.getStatusCode()+".");
            }
            public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){return !publicWebUri(r.getUrl());}
        });
        siteView.setDownloadListener((address,agent,disposition,mime,length)->{
            try{
                Uri target=Uri.parse(address);
                if(publicWebUri(target))startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW,target));
            }catch(RuntimeException error){
                android.widget.Toast.makeText(this,"Не найден браузер для загрузки.",android.widget.Toast.LENGTH_SHORT).show();
            }
        });
        sitePanel.addView(siteView,new android.widget.LinearLayout.LayoutParams(-1,0,1));
        addContentView(sitePanel,new android.view.ViewGroup.LayoutParams(-1,-1));sitePanel.requestApplyInsets();
        siteView.loadUrl(url);
    }
    void closeSite(){closeSite(true);}
    void closeSite(boolean notify){
        ((android.view.ViewGroup)sitePanel.getParent()).removeView(sitePanel);
        if(siteLoadDeadline!=null)siteView.removeCallbacks(siteLoadDeadline);
        siteLoadDeadline=null;
        sitePanel.removeView(siteView);siteView.destroy();sitePanel=null;siteView=null;
        android.webkit.CookieManager.getInstance().flush();
        web.evaluateJavascript("window.statsExternal?.(false)",null);
        if(notify)web.evaluateJavascript("siteClosed()",null);
    }
    private String releaseError(Exception e){
        return e instanceof IOException&&e.getMessage()!=null?e.getMessage():"Не удалось проверить или загрузить релиз.";
    }
    private void releaseEvent(String kind,String data){
        runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("window.githubReleaseEvent?.("+JSONObject.quote(kind)+","+JSONObject.quote(data)+")",null);});
    }
    private void launchUpdateInstaller(){
        if(isDestroyed())return;
        Uri uri=Uri.parse("content://"+getPackageName()+".update/update.apk");
        android.content.Intent intent=new android.content.Intent(android.content.Intent.ACTION_VIEW);
        intent.setDataAndType(uri,"application/vnd.android.package-archive");
        intent.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
        try{
            startActivity(intent);
            releaseEvent("install","Подтвердите обновление в системном установщике.");
        }catch(RuntimeException e){releaseEvent("error","Системный установщик APK недоступен.");}
    }
    private void reportStats(String callback,String message){
        if(!isDestroyed())web.evaluateJavascript(callback+"("+JSONObject.quote(message)+")",null);
    }
    private void openStatsPicker(String action,int requestCode){
        android.content.Intent intent=new android.content.Intent(action);
        boolean export=requestCode==EXPORT_STATS||requestCode==EXPORT_LIBRARY;
        intent.setType(export?"application/json":"*/*");
        intent.addCategory(android.content.Intent.CATEGORY_OPENABLE);
        if(export)intent.putExtra(android.content.Intent.EXTRA_TITLE,requestCode==EXPORT_LIBRARY?"MangaShelf-library.json":"MangaShelf-statistics.json");
        try{startActivityForResult(intent,requestCode);}
        catch(android.content.ActivityNotFoundException e){
            pendingStatsExport=null;
            pendingLibraryExport=null;
            reportStats(requestCode==EXPORT_LIBRARY?"libraryExportFinish":requestCode==IMPORT_LIBRARY?"libraryImportFinish":export?"statsExportFinish":"statsImportFinish","На устройстве недоступен выбор файлов.");
        }
    }
    @Override protected void onActivityResult(int requestCode,int resultCode,android.content.Intent result){
        super.onActivityResult(requestCode,resultCode,result);
        if(requestCode==IMPORT_ARCHIVES){
            if(resultCode!=RESULT_OK||result==null)return;
            android.content.ClipData list=result.getClipData();
            if(list!=null)for(int i=0;i<Math.min(24,list.getItemCount());i++)importArchive(list.getItemAt(i).getUri());
            else importArchive(result.getData());
            return;
        }
        final boolean library=requestCode==EXPORT_LIBRARY||requestCode==IMPORT_LIBRARY;
        if(!library&&requestCode!=EXPORT_STATS&&requestCode!=IMPORT_STATS)return;
        final boolean export=requestCode==EXPORT_STATS||requestCode==EXPORT_LIBRARY;
        final String contents=export?(library?pendingLibraryExport:pendingStatsExport):null;
        if(export){if(library)pendingLibraryExport=null;else pendingStatsExport=null;}
        if(resultCode!=RESULT_OK||result==null||result.getData()==null)return;
        final android.net.Uri uri=result.getData();
        workers.execute(()->{
            String error="",imported=null;
            try{
                if(export){
                    if(contents==null)throw new IOException();
                    try(OutputStream out=getContentResolver().openOutputStream(uri,"wt")){
                        if(out==null)throw new IOException();
                        out.write(contents.getBytes(java.nio.charset.StandardCharsets.UTF_8));
                    }
                }else{
                    try(InputStream in=getContentResolver().openInputStream(uri);ByteArrayOutputStream out=new ByteArrayOutputStream()){
                        if(in==null)throw new IOException();
                        byte[] bytes=new byte[8192];
                        for(int n;(n=in.read(bytes))!=-1;){
                            if(out.size()+n>STATS_LIMIT)throw new IOException("Файл статистики слишком большой.");
                            out.write(bytes,0,n);
                        }
                        imported=out.toString("UTF-8");
                    }
                }
            }catch(IOException|SecurityException e){error=export?"Не удалось сохранить статистику.":"Не удалось прочитать файл статистики.";}
            final String payload=imported, status=error;
            runOnUiThread(()->{
                if(payload!=null&&!isDestroyed()){
                    for(int start=0;start<payload.length();){
                        int end=Math.min(payload.length(),start+30000);
                        if(end<payload.length()&&Character.isHighSurrogate(payload.charAt(end-1)))end--;
                        reportStats(library?"libraryImportPart":"statsImportPart",payload.substring(start,end));start=end;
                    }
                }
                reportStats(library?(export?"libraryExportFinish":"libraryImportFinish"):(export?"statsExportFinish":"statsImportFinish"),status);
            });
        });
    }
    private boolean appReady;
    @Override protected void onNewIntent(android.content.Intent intent){
        super.onNewIntent(intent);
        setIntent(intent);
        if(appReady)receiveShare(intent);
    }
    private void receiveShare(android.content.Intent intent){
        if(intent==null)return;
        String action=intent.getAction();
        if("ru.shelf.reader.WATCH_CHAPTER".equals(action)){
            Uri uri=intent.getData();
            String work=intent.getStringExtra("work"),chapter=uri==null?null:uri.getLastPathSegment();
            if(work!=null&&chapter!=null&&work.matches("[a-f0-9-]{36}")&&chapter.matches("[a-f0-9-]{36}"))
                web.evaluateJavascript("window.LibraryPlus?.openWatched("+JSONObject.quote(work)+","+JSONObject.quote(chapter)+")",null);
            setIntent(new android.content.Intent(this,Reader.class));return;
        }
        if(!android.content.Intent.ACTION_SEND.equals(action)&&!android.content.Intent.ACTION_SEND_MULTIPLE.equals(action))return;
        if(sitePanel!=null)closeSite(false);
        try{
            android.content.ClipData clip=intent.getClipData();
            boolean files=false;
            if(clip!=null){
                for(int i=0;i<Math.min(24,clip.getItemCount());i++){
                    Uri uri=clip.getItemAt(i).getUri();
                    if(uri!=null&&"content".equals(uri.getScheme())){importArchive(uri);files=true;}
                }
            }
            if(files)return;
            if(android.content.Intent.ACTION_SEND_MULTIPLE.equals(action)){
                ArrayList<Uri> uris=intent.getParcelableArrayListExtra(android.content.Intent.EXTRA_STREAM);
                if(uris!=null)for(int i=0;i<Math.min(24,uris.size());i++)importArchive(uris.get(i));
                return;
            }
            Uri shared=intent.getParcelableExtra(android.content.Intent.EXTRA_STREAM);
            if(shared!=null&&"content".equals(shared.getScheme())){importArchive(shared);return;}
            CharSequence address=intent.getCharSequenceExtra(android.content.Intent.EXTRA_TEXT);
            if(address==null&&clip!=null&&clip.getItemCount()>0)address=clip.getItemAt(0).getText();
            if(address!=null&&address.length()<8192)web.evaluateJavascript("window.receiveSharedLink?.("+JSONObject.quote(address.toString())+")",null);
        }catch(RuntimeException ignored){
            android.widget.Toast.makeText(this,"Не удалось открыть полученный файл или ссылку.",android.widget.Toast.LENGTH_SHORT).show();
        }finally{setIntent(new android.content.Intent(this,Reader.class));}
    }
    private void importArchive(Uri uri){
        if(uri==null||!"content".equals(uri.getScheme()))return;
        workers.execute(()->{
            String name="";
            try(android.database.Cursor row=getContentResolver().query(uri,new String[]{android.provider.OpenableColumns.DISPLAY_NAME},null,null,null)){
                if(row!=null&&row.moveToFirst()&&!row.isNull(0))name=row.getString(0);
            }catch(RuntimeException ignored){}
            int dot=name.lastIndexOf('.');
            String format=dot<0?"":name.substring(dot+1).toLowerCase(Locale.ROOT);
            if(format.isEmpty()){
                try{
                    String mime=getContentResolver().getType(uri);
                    if("application/pdf".equals(mime))format="pdf";
                    if("application/epub+zip".equals(mime))format="epub";
                    if("application/zip".equals(mime)||"application/vnd.comicbook+zip".equals(mime))format="zip";
                    if("application/vnd.rar".equals(mime)||"application/vnd.comicbook-rar".equals(mime))format="cbr";
                }catch(RuntimeException ignored){}
            }
            if(!Arrays.asList("zip","cbz","cbr","pdf","epub").contains(format)){
                String note="mobi".equals(format)||"azw3".equals(format)?"MOBI и AZW3 пока не открываются в МангаПолке.":"Поддерживаются EPUB с изображениями, PDF, CBZ, CBR и ZIP.";
                runOnUiThread(()->android.widget.Toast.makeText(this,note,android.widget.Toast.LENGTH_LONG).show());
                return;
            }
            String label=(dot>0?name.substring(0,dot):name).trim();
            String title=label.isEmpty()?"Локальный комикс":label.substring(0,Math.min(160,label.length()));
            offline.importArchive(uri,title,format);
            runOnUiThread(()->{if(!isDestroyed())web.evaluateJavascript("document.getElementById('downloadsToggle')?.click()",null);});
        });
    }
    @Override protected void onPause(){
        if(web!=null)web.evaluateJavascript("window.save?.();window.LibraryPlus?.flushBackup()",null);
        super.onPause();
    }
    @Override public void onBackPressed(){if(sitePanel!=null){if(siteView.canGoBack())siteView.goBack();else closeSite();}else web.evaluateJavascript("back()",null);}
    @Override public void onDestroy(){for(FutureTask<Void> task:catalogJobs.values())task.cancel(true);catalogJobs.clear();catalogWorkers.shutdownNow();workers.shutdownNow();releaseWorker.shutdownNow();if(sitePanel!=null)closeSite(false);if(offline!=null)offline.close();web.destroy();super.onDestroy();}
}
