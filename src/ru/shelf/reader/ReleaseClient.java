package ru.shelf.reader;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.*;

final class ReleaseClient {
    static final String APK="MangaPolka.apk";
    static final String MANIFEST="update.json";
    static final String PREFS="github-releases";
    static final long DAY=86400000L, MAX_APK=100L*1024*1024;

    private ReleaseClient(){}

    static SharedPreferences prefs(Context context){return context.getSharedPreferences(PREFS,0);}
    static boolean repository(String value){
        return value!=null&&value.matches("[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}");
    }
    static boolean expectedAsset(String value,String repo,String tag,String name){
        return repository(repo)&&tag.matches("v[0-9]+\\.[0-9]+\\.[0-9]+")
            &&value.equals("https://github.com/"+repo+"/releases/download/"+tag+"/"+name);
    }
    static boolean trustedHost(URI uri){
        return "https".equals(uri.getScheme())&&uri.getUserInfo()==null&&uri.getPort()==-1
            &&Arrays.asList("api.github.com","github.com","release-assets.githubusercontent.com",
                "objects.githubusercontent.com").contains(uri.getHost());
    }
    private static HttpURLConnection connect(String address)throws Exception{
        URL url=new URL(address);
        for(int hops=0;hops<5;hops++){
            if(!trustedHost(url.toURI()))throw new IOException("Недоверенный адрес обновления.");
            HttpURLConnection c=(HttpURLConnection)url.openConnection();
            c.setInstanceFollowRedirects(false);
            c.setConnectTimeout(8000);
            c.setReadTimeout(12000);
            c.setRequestProperty("User-Agent","MangaPolka Android");
            int status;
            try{status=c.getResponseCode();}catch(IOException e){c.disconnect();throw e;}
            if(Arrays.asList(301,302,303,307,308).contains(status)){
                String location=c.getHeaderField("Location");
                c.disconnect();
                if(location==null)throw new IOException("GitHub вернул пустое перенаправление.");
                url=new URL(url,location);
                continue;
            }
            if(status==200)return c;
            c.disconnect();
            if(status==404)throw new IOException("Публичный репозиторий или релиз GitHub не найден.");
            throw new IOException("GitHub вернул HTTP "+status+".");
        }
        throw new IOException("Слишком много перенаправлений.");
    }
    private static String read(String address,int limit)throws Exception{
        HttpURLConnection c=connect(address);
        try(InputStream in=c.getInputStream();ByteArrayOutputStream bytes=new ByteArrayOutputStream()){
            byte[] buf=new byte[8192];
            for(int n;(n=in.read(buf))!=-1;){
                if(bytes.size()+n>limit)throw new IOException("Слишком большой ответ GitHub.");
                bytes.write(buf,0,n);
            }
            return new String(bytes.toByteArray(),StandardCharsets.UTF_8);
        }finally{c.disconnect();}
    }
    private static String uniqueAsset(JSONArray assets,String name)throws Exception{
        String found=null;
        for(int i=0;i<assets.length();i++){
            JSONObject row=assets.getJSONObject(i);
            if(!name.equals(row.optString("name")))continue;
            if(found!=null)throw new IOException("Неоднозначный файл релиза.");
            found=row.getString("browser_download_url");
        }
        if(found==null)throw new IOException("Релиз не содержит "+name+".");
        return found;
    }
    static JSONObject check(Context context,String repo)throws Exception{
        if(!repository(repo))throw new IOException("Укажите репозиторий GitHub в формате владелец/репозиторий.");
        SharedPreferences state=prefs(context);
        state.edit().putLong("attempt",System.currentTimeMillis()).apply();
        JSONObject release=new JSONObject(read("https://api.github.com/repos/"+repo+"/releases/latest",1024*1024));
        String tag=release.getString("tag_name");
        JSONArray assets=release.getJSONArray("assets");
        String metadata=uniqueAsset(assets,MANIFEST),apk=uniqueAsset(assets,APK);
        if(!expectedAsset(metadata,repo,tag,MANIFEST)||!expectedAsset(apk,repo,tag,APK)
            ||release.optBoolean("draft")||release.optBoolean("prerelease"))
            throw new IOException("Релиз не прошёл проверку происхождения.");
        JSONObject manifest=new JSONObject(read(metadata,16384));
        int code=manifest.getInt("versionCode");
        long size=manifest.getLong("size");
        String version=manifest.getString("versionName"),digest=manifest.getString("sha256");
        if(manifest.getInt("schema")!=1||!tag.equals("v"+version)||!context.getPackageName().equals(manifest.getString("packageName"))
            ||code<1||size<1||size>MAX_APK||!digest.matches("[a-f0-9]{64}"))
            throw new IOException("Данные релиза не прошли проверку.");
        PackageInfo installed=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
        String notes=release.optString("body","");
        return new JSONObject().put("repo",repo).put("version",version).put("code",code)
            .put("available",code>versionCode(installed)).put("size",size).put("sha256",digest).put("apk",apk)
            .put("notes",notes.substring(0,Math.min(notes.length(),26000)));
    }
    static synchronized File download(Context context,JSONObject update)throws Exception{
        File folder=new File(context.getCacheDir(),"apk-updates");
        if(!folder.isDirectory()&&!folder.mkdirs())throw new IOException("Не удалось создать временную папку.");
        File temporary=File.createTempFile("update-",".apk",folder),target=new File(folder,"update.apk");
        try{
            MessageDigest hash=MessageDigest.getInstance("SHA-256");
            long count=0,size=update.getLong("size");
            HttpURLConnection c=connect(update.getString("apk"));
            try(InputStream in=c.getInputStream();OutputStream out=new FileOutputStream(temporary)){
                byte[] buf=new byte[32768];
                for(int n;(n=in.read(buf))!=-1;){
                    count+=n;
                    if(count>size||count>MAX_APK)throw new IOException("Размер APK не совпадает с релизом.");
                    hash.update(buf,0,n);
                    out.write(buf,0,n);
                }
            }finally{c.disconnect();}
            if(count!=size||!hex(hash.digest()).equals(update.getString("sha256")))
                throw new IOException("Контрольная сумма APK не совпадает.");
            verifyApk(context,temporary,update);
            if(!temporary.renameTo(target))throw new IOException("Не удалось подготовить установку.");
            return target;
        }finally{temporary.delete();}
    }
    private static void verifyApk(Context context,File file,JSONObject update)throws Exception{
        PackageManager manager=context.getPackageManager();
        int flags=Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;
        PackageInfo archive=manager.getPackageArchiveInfo(file.getPath(),flags);
        PackageInfo installed=manager.getPackageInfo(context.getPackageName(),flags);
        if(archive==null||!context.getPackageName().equals(archive.packageName)
            ||versionCode(archive)!=update.getInt("code")||versionCode(archive)<=versionCode(installed)
            ||!update.getString("version").equals(archive.versionName))
            throw new IOException("APK не соответствует версии или пакету МангаПолки.");
        Set<String> current=signers(installed),candidate=signers(archive);
        if(current.isEmpty()||!current.equals(candidate))throw new IOException("Подпись APK отличается от установленного приложения.");
    }
    static String cached(Context context){
        try{
            JSONObject cached=new JSONObject(prefs(context).getString("latest","{}"));
            if(!cached.has("code"))return "";
            PackageInfo installed=context.getPackageManager().getPackageInfo(context.getPackageName(),0);
            cached.put("available",cached.getInt("code")>versionCode(installed));
            return cached.toString();
        }catch(Exception ignored){return "";}
    }
    private static long versionCode(PackageInfo pack){
        return Build.VERSION.SDK_INT>=28?pack.getLongVersionCode():pack.versionCode;
    }
    private static Set<String> signers(PackageInfo pack)throws Exception{
        Signature[] values=Build.VERSION.SDK_INT>=28
            ?(pack.signingInfo==null?null:pack.signingInfo.getApkContentsSigners()):pack.signatures;
        Set<String> hashes=new HashSet<>();
        if(values!=null)for(Signature value:values)
            hashes.add(hex(MessageDigest.getInstance("SHA-256").digest(value.toByteArray())));
        return hashes;
    }
    static String hex(byte[] bytes){
        StringBuilder text=new StringBuilder(bytes.length*2);
        for(byte b:bytes)text.append(Character.forDigit((b>>4)&15,16)).append(Character.forDigit(b&15,16));
        return text.toString();
    }
}
