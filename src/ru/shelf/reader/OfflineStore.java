package ru.shelf.reader;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.*;
import java.util.*;
import java.util.concurrent.*;
import java.util.zip.*;
import org.json.*;

final class OfflineStore {
    static final String DUKE="https://law.duke.edu/centers/cspd/comics/digital/boundbylaw_jpgs.zip";
    static final long FILE_LIMIT=140L*1024*1024, TOTAL_LIMIT=650L*1024*1024;
    private static final String ID="[a-zA-Z0-9_-]{1,90}";
    private final Reader app;
    private final File root;
    private final ExecutorService queue=Executors.newFixedThreadPool(2);
    private final Set<String> paused=ConcurrentHashMap.newKeySet(), running=ConcurrentHashMap.newKeySet();

    OfflineStore(Reader activity){
        app=activity;
        root=new File(app.getFilesDir(),"offline");
        root.mkdirs();
        queue.execute(()->{
            File[] stale=root.listFiles(file->file.isDirectory()&&file.getName().endsWith(".work")
                &&System.currentTimeMillis()-file.lastModified()>24L*60*60*1000);
            if(stale!=null)for(File directory:stale)clearTree(directory);
        });
    }
    boolean wifi(){
        ConnectivityManager manager=(ConnectivityManager)app.getSystemService(Context.CONNECTIVITY_SERVICE);
        if(manager==null)return false;
        NetworkCapabilities caps=manager.getNetworkCapabilities(manager.getActiveNetwork());
        return caps!=null&&caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI);
    }
    private void post(String id,String status,String note,int count){
        app.runOnUiThread(()->{
            if(!app.isDestroyed())app.web.evaluateJavascript("window.offlineEvent?.("+JSONObject.quote(id)+","+JSONObject.quote(status)+","+JSONObject.quote(note)+","+count+")",null);
        });
    }
    void importArchive(Uri uri,String title,String format){
        final String id="local-"+UUID.randomUUID();
        run(id,title,format,()->app.getContentResolver().openInputStream(uri));
    }
    void importKindleVolume(String address,String title){
        Uri uri=Uri.parse(address);
        String path=uri.getPath();
        if(!"https".equals(uri.getScheme())||!"share.kindlemanga.ru".equals(uri.getHost())||path==null)return;
        String suffix=path.substring(path.lastIndexOf('.')+1).toLowerCase(Locale.ROOT);
        if(!Arrays.asList("zip","cbz","cbr","pdf","epub").contains(suffix))return;
        final String id="local-"+UUID.randomUUID();
        run(id,title,suffix,()->{
            java.net.HttpURLConnection connection=app.connect(address,"https://www.kindlemanga.ru/","kindle-volume");
            if(connection.getContentLengthLong()>FILE_LIMIT){connection.disconnect();throw new IOException("Том превышает 140 МБ.");}
            try{
                return new FilterInputStream(connection.getInputStream()){
                    @Override public void close()throws IOException{try{super.close();}finally{connection.disconnect();}}
                };
            }catch(IOException e){connection.disconnect();throw e;}
        });
    }
    private interface Source {InputStream open()throws IOException;}
    void download(String id,String url,String title,boolean onlyWifi){
        if(!"duke-bound-by-law".equals(id)||!DUKE.equals(url)){post(id,"error","Адрес архива не входит в список разрешённых загрузок",0);return;}
        if(onlyWifi&&!wifi()){post(id,"paused","Ожидает Wi-Fi",0);return;}
        if(!running.add(id))return;
        paused.remove(id);
        post(id,"running",title,0);
        queue.execute(()->{
            File partial=new File(root,id+".part");
            File validators=new File(root,id+".etag");
            File temporary=new File(root,id+".work");
            try{
                requireNetwork(id,onlyWifi);
                long offset=partial.length();
                String validator=validators.isFile()?new String(new android.util.AtomicFile(validators).readFully(),java.nio.charset.StandardCharsets.UTF_8):"";
                if(validator.isEmpty()||offset>=FILE_LIMIT)offset=0;
                transfer(id,url,onlyWifi,partial,validators,offset,validator);
                requireNetwork(id,false);
                clearTree(temporary);temporary.mkdirs();
                List<String> names=extract(id,partial,temporary);
                if(paused.contains(id))throw new InterruptedIOException("Остановлено");
                if(!finish(id,title,names,temporary,"",""))throw new IOException("Не удалось сохранить архив или превышен лимит 650 МБ");
                partial.delete();validators.delete();
                post(id,"ready",title,names.size());
            }catch(java.net.SocketTimeoutException e){post(id,"paused","Сервер не ответил вовремя. Загрузку можно возобновить.",0);}
            catch(InterruptedIOException e){post(id,"paused",e.getMessage()==null?"Остановлено":e.getMessage(),0);}
            catch(ZipException|JSONException e){
                partial.delete();validators.delete();post(id,"error","Архив не удалось распаковать",0);
            }catch(IOException|RuntimeException e){post(id,"error",e.getMessage()==null?"Ошибка загрузки":e.getMessage(),0);}
            finally{running.remove(id);clearTree(temporary);}
        });
    }
    private void transfer(String id,String url,boolean onlyWifi,File partial,File validators,long offset,String validator)throws IOException{
        java.net.HttpURLConnection connection;
        try{
            connection=app.connect(url,"https://cspd.law.duke.edu/","",
                offset>0?"bytes="+offset+"-":"bytes=0-",offset>0?validator:null);
        }catch(Reader.HttpFailure error){
            if(offset==0||!"HTTP 416".equals(error.getMessage()))throw error;
            transfer(id,url,onlyWifi,partial,validators,0,"");return;
        }
        try{
            int status=connection.getResponseCode();
            String etag=connection.getHeaderField("ETag");
            boolean append=offset>0&&status==206;
            if(append&&(!validator.equals(etag)||!String.valueOf(connection.getHeaderField("Content-Range")).startsWith("bytes "+offset+"-"))){
                connection.disconnect();
                requireNetwork(id,onlyWifi);
                transfer(id,url,onlyWifi,partial,validators,0,"");return;
            }
            if(!append){
                offset=0;validators.delete();
                if(etag!=null&&!etag.isEmpty()&&etag.charAt(0)==34&&etag.length()<=300){
                    try(OutputStream target=new FileOutputStream(validators)){target.write(etag.getBytes(java.nio.charset.StandardCharsets.UTF_8));}
                }
            }
            try(InputStream in=connection.getInputStream();OutputStream out=new FileOutputStream(partial,append)){
                byte[] buffer=new byte[32768];
                long size=offset;
                for(int n;(n=in.read(buffer))!=-1;){
                    requireNetwork(id,onlyWifi);size+=n;
                    if(size>FILE_LIMIT)throw new IOException("Архив превышает размер 140 МБ");
                    out.write(buffer,0,n);
                }
            }
        }finally{connection.disconnect();}
    }
    private void requireNetwork(String id,boolean onlyWifi)throws InterruptedIOException{
        if(paused.contains(id)||Thread.currentThread().isInterrupted())throw new InterruptedIOException("Остановлено");
        if(onlyWifi&&!wifi())throw new InterruptedIOException("Ожидает Wi-Fi");
    }
    private void run(String id,String title,String format,Source source){
        if(!id.matches(ID)||!running.add(id))return;
        paused.remove(id);
        post(id,"running",title,0);
        queue.execute(()->{
            File temporary=new File(root,id+".work");
            try{
                clearTree(temporary);temporary.mkdirs();
                File archive=new File(temporary,"incoming.archive");
                java.security.MessageDigest digest=java.security.MessageDigest.getInstance("SHA-256");
                try(InputStream in=source.open();OutputStream out=new java.security.DigestOutputStream(new FileOutputStream(archive),digest)){
                    if(in==null)throw new IOException("Файл недоступен");
                    copy(id,in,out,FILE_LIMIT);
                }
                StringBuilder hash=new StringBuilder();
                for(byte value:digest.digest())hash.append(Character.forDigit((value>>4)&15,16)).append(Character.forDigit(value&15,16));
                String actualTitle=title;
                List<String> names;
                switch(format){
                    case "pdf":
                        File pdf=new File(temporary,"book.pdf");
                        if(!archive.renameTo(pdf))throw new IOException("Не удалось подготовить PDF.");
                        names=PdfPages.index(pdf);
                        break;
                    case "epub":
                        try(ZipFile zip=new ZipFile(archive)){
                            ComicEpub.Book result=ComicEpub.extract(zip,temporary,FILE_LIMIT,
                                ()->paused.contains(id)||Thread.currentThread().isInterrupted());
                            names=result.pages;
                            if(!result.title.isEmpty()&&!title.matches("(?i).*(?:том|vol(?:ume)?|\\bv)\\.?[ _.-]*\\d+.*"))actualTitle=result.title;
                        }
                        archive.delete();
                        break;
                    default:
                        names=extract(id,archive,temporary);
                        archive.delete();
                }
                if(paused.contains(id))throw new InterruptedIOException();
                if(!finish(id,actualTitle,names,temporary,format,hash.toString()))throw new IOException("Не удалось сохранить книгу или превышен лимит 650 МБ");
                post(id,"ready",actualTitle,names.size());
            }catch(InterruptedIOException ignored){post(id,"paused","Остановлено",0);}
            catch(IOException|JSONException|java.security.NoSuchAlgorithmException|RuntimeException e){post(id,"error",e.getMessage()==null?"Ошибка архива":e.getMessage(),0);}
            finally{running.remove(id);clearTree(temporary);}
        });
    }
    private long copy(String id,InputStream in,OutputStream out,long limit)throws IOException{
        long size=0;
        byte[] buffer=new byte[32768];
        for(int n;(n=in.read(buffer))!=-1;){
            if(paused.contains(id)||Thread.currentThread().isInterrupted())throw new InterruptedIOException();
            size+=n;if(size>limit)throw new IOException("Архив превышает размер 140 МБ");
            out.write(buffer,0,n);
        }
        return size;
    }
    static String extension(String name){
        int dot=name.lastIndexOf('.');
        if(dot<0)return "";
        String ext=name.substring(dot+1).toLowerCase(Locale.ROOT);
        return Arrays.asList("jpg","jpeg","png","webp","avif","gif").contains(ext)?ext:"";
    }
    private List<String> extract(String id,File archive,File destination)throws IOException{
        if(RarPages.isRar(archive))return RarPages.extract(archive,destination,FILE_LIMIT,
            ()->paused.contains(id)||Thread.currentThread().isInterrupted(),OfflineStore::extension,OfflineStore::natural);
        try(ZipFile zip=new ZipFile(archive)){
            List<ZipEntry> entries=new ArrayList<>();
            for(Enumeration<? extends ZipEntry> it=zip.entries();it.hasMoreElements();){
                ZipEntry entry=it.nextElement();
                String name=entry.getName();
                if(!entry.isDirectory()&&!name.startsWith("__MACOSX/")&&!new File(name).getName().startsWith(".")&&!extension(name).isEmpty())entries.add(entry);
                if(entries.size()>1500)throw new IOException("В архиве больше 1500 изображений");
            }
            entries.sort((a,b)->natural(a.getName()).compareTo(natural(b.getName())));
            List<String> names=new ArrayList<>();
            long used=0;
            for(ZipEntry entry:entries){
                String file=names.size()+"."+extension(entry.getName());
                try(InputStream in=zip.getInputStream(entry);OutputStream out=new FileOutputStream(new File(destination,file))){
                    used+=copy(id,in,out,Math.min(16L*1024*1024,FILE_LIMIT-used));
                }
                names.add(file);
            }
            if(names.isEmpty())throw new IOException("В ZIP/CBZ нет поддерживаемых страниц");
            return names;
        }
    }
    static String natural(String name){
        return name.toLowerCase(Locale.ROOT).replaceAll("(\\d+)", "0000000000$1").replaceAll("0+(\\d{10})(?!\\d)", "$1");
    }
    private synchronized boolean finish(String id,String title,List<String> names,File temporary,String format,String signature)throws IOException,JSONException{
        File target=new File(root,id);
        if(target.exists())return false;
        long stored=total(root);
        if(stored>TOTAL_LIMIT)return false;
        JSONObject data=new JSONObject().put("id",id).put("title",title).put("pages",new JSONArray(names));
        if(!format.isEmpty())data.put("fileFormat",format).put("signature",signature);
        try(OutputStream out=new FileOutputStream(new File(temporary,"index.json"))){
            out.write(data.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8));
        }
        return temporary.renameTo(target);
    }
    void pause(String id){if(id!=null)paused.add(id);}
    synchronized void remove(String id){
        if(id!=null&&id.matches(ID)&&!running.contains(id)){
            clearTree(new File(root,id));
            new File(root,id+".part").delete();new File(root,id+".etag").delete();
        }
    }
    String list(){
        JSONArray result=new JSONArray();
        File[] files=root.listFiles();
        if(files!=null)for(File folder:files)if(folder.isDirectory()&&folder.getName().matches(ID)){
            try{
                File manifest=new File(folder,"index.json");
                byte[] raw=new android.util.AtomicFile(manifest).readFully();
                result.put(new JSONObject(new String(raw,java.nio.charset.StandardCharsets.UTF_8)));
            }catch(Exception ignored){}
        }
        return result.toString();
    }
    WebResourceResponse image(String id,String name)throws IOException{
        if(id==null||name==null||!id.matches(ID)||!name.matches("[0-9]{1,4}\\.[a-z]+"))throw new IOException("Путь к странице недоступен");
        if(name.endsWith(".pdf")){
            int number=Integer.parseInt(name.substring(0,name.length()-4));
            return new WebResourceResponse("image/jpeg",null,PdfPages.image(new File(new File(root,id),"book.pdf"),number));
        }
        if(extension(name).isEmpty())throw new IOException("Формат страницы недоступен");
        File file=new File(new File(root,id),name);
        String ext=extension(name),mime=("jpg".equals(ext)?"jpeg":ext);
        return new WebResourceResponse("image/"+mime,null,new FileInputStream(file));
    }
    private static long total(File file){
        if(!file.isDirectory())return file.length();
        File[] children=file.listFiles();if(children==null)return 0;
        long size=0;for(File child:children)size+=total(child);return size;
    }
    private static void clearTree(File file){
        File[] children=file.listFiles();if(children!=null)for(File child:children)clearTree(child);
        file.delete();
    }
    void close(){queue.shutdownNow();}
}
