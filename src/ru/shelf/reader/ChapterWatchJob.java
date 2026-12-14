package ru.shelf.reader;

import android.app.*;
import android.app.job.*;
import android.content.*;
import java.io.*;
import java.net.*;
import java.util.LinkedHashSet;
import java.util.concurrent.*;
import org.json.*;

/** One small Russian feed request per watched MangaDex series, rotated across runs. */
public final class ChapterWatchJob extends JobService {
    private static final int ID=128811;
    private static final String UUID="[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}";
    private final ExecutorService queue=Executors.newSingleThreadExecutor();
    private Future<?> running;
    private static SharedPreferences prefs(Context c){return c.getSharedPreferences("chapter-watch",MODE_PRIVATE);}
    static void configure(Context c,String raw,int hours,boolean wifi){
        if(raw==null||raw.length()>180000)return;
        try{
            JSONArray input=new JSONArray(raw),list=new JSONArray();
            for(int i=0;i<Math.min(500,input.length());i++){
                JSONObject row=input.getJSONObject(i);
                if(row.optString("id").matches(UUID)&&row.optString("title").length()<=250)list.put(row);
            }
            String items=list.toString();
            SharedPreferences p=prefs(c);
            if(!items.equals(p.getString("items","")))p.edit().putString("items",items).apply();
            JobScheduler scheduler=c.getSystemService(JobScheduler.class);
            if(list.length()==0){if(scheduler.getPendingJob(ID)!=null)scheduler.cancel(ID);return;}
            p.edit().putBoolean("wifiOnly",wifi).apply();
            int network=wifi?JobInfo.NETWORK_TYPE_UNMETERED:JobInfo.NETWORK_TYPE_ANY;
            long interval=Math.max(2,Math.min(48,hours))*3600000L;
            JobInfo previous=scheduler.getPendingJob(ID);
            if(previous!=null&&previous.getNetworkType()==network&&previous.getIntervalMillis()==interval)return;
            scheduler.schedule(new JobInfo.Builder(ID,new ComponentName(c,ChapterWatchJob.class))
                    .setPeriodic(interval).setRequiredNetworkType(network).setPersisted(true).build());
        }catch(JSONException ignored){}
    }
    private static final class RateLimit extends IOException {}
    private JSONArray latest(String work) throws IOException,JSONException{
        URL url=new URL("https://api.mangadex.org/manga/"+work+"/feed?translatedLanguage%5B%5D=ru&order%5BpublishAt%5D=desc&limit=20");
        HttpURLConnection conn=(HttpURLConnection)url.openConnection();
        conn.setInstanceFollowRedirects(false);conn.setConnectTimeout(6000);conn.setReadTimeout(6000);
        conn.setRequestProperty("User-Agent","MangaPolka/2.3");
        try{
            if(conn.getResponseCode()==429)throw new RateLimit();
            if(conn.getResponseCode()!=200)return null;
            try(InputStream in=conn.getInputStream();ByteArrayOutputStream body=new ByteArrayOutputStream()){
                byte[] buf=new byte[4096];int read;
                while((read=in.read(buf))!=-1){
                    if(body.size()+read>192*1024)return null;
                    body.write(buf,0,read);
                }
                JSONArray rows=new JSONObject(body.toString("UTF-8")).getJSONArray("data");
                JSONArray valid=new JSONArray();
                for(int i=0;i<rows.length();i++){
                    JSONObject r=rows.getJSONObject(i),a=r.getJSONObject("attributes");
                    if("ru".equals(a.optString("translatedLanguage"))&&a.optString("chapter").matches("[0-9]{1,6}(\\.[0-9]{1,6})?")
                       &&a.optInt("pages")>0&&a.isNull("externalUrl")&&r.optString("id").matches(UUID))valid.put(r);
                }
                return valid;
            }
        }finally{conn.disconnect();}
    }
    private void check(JobParameters args){
        SharedPreferences p=prefs(this);
        try{
            String settings=p.getString("items","[]");
            JSONArray list=new JSONArray(settings);
            int start=p.getInt("offset",0);
            for(int i=0;i<Math.min(list.length(),6)&&!Thread.currentThread().isInterrupted();i++){
                if(p.getBoolean("wifiOnly",false)){
                    android.net.ConnectivityManager cm=getSystemService(android.net.ConnectivityManager.class);
                    android.net.NetworkCapabilities caps=cm.getNetworkCapabilities(cm.getActiveNetwork());
                    if(caps==null||!caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI))break;
                }
                int pos=(start+i)%list.length();
                JSONObject work=list.getJSONObject(pos);
                String id=work.getString("id");
                try{
                    JSONArray rows=latest(id);
                    if(!settings.equals(p.getString("items","[]"))||Thread.currentThread().isInterrupted())break;
                    if(rows!=null)process(p,work,id,rows);
                }catch(RateLimit pause){
                    // Pause all requests to this provider, rotate fairly on the next run.
                    p.edit().putInt("offset",(pos+1)%list.length()).apply();
                    break;
                }catch(IOException|JSONException|SecurityException unavailable){
                    // One failed title must not starve the rest of the shelf.
                    p.edit().putLong("lastFailure",System.currentTimeMillis()).apply();
                }
                p.edit().putInt("offset",(pos+1)%list.length()).apply();
                if(i+1<list.length())Thread.sleep(450);
            }
        }catch(InterruptedException stopped){Thread.currentThread().interrupt();}
        catch(Exception ignored){}
        if(!Thread.currentThread().isInterrupted())jobFinished(args,false);
    }
    private void process(SharedPreferences prefs,JSONObject work,String id,JSONArray rows)throws JSONException{
        String key="seen.v2."+id;
        boolean initial=!prefs.contains(key);
        JSONArray previous=new JSONArray(prefs.getString(key,"[]"));
        LinkedHashSet<String> seen=new LinkedHashSet<>();
        for(int i=0;i<previous.length();i++)seen.add(previous.getString(i));
        JSONObject newest=null;
        // First successful fetch after migration establishes a silent baseline.
        for(int i=rows.length()-1;i>=0;i--){
            JSONObject row=rows.getJSONObject(i),a=row.getJSONObject("attributes");
            String event=ChapterEvent.key(a.optString("volume",""),a.getString("chapter"));
            if(seen.add(event)&&!initial)newest=row;
        }
        while(seen.size()>256)seen.remove(seen.iterator().next());
        if(newest!=null){
            JSONObject a=newest.getJSONObject("attributes");
            String volume=a.optString("volume","");
            String label=(volume.isEmpty()?"":"Том "+volume+" · ")+a.getString("chapter");
            notifyChapter(work,label,newest.getString("id"));
        }
        prefs.edit().putString(key,new JSONArray(seen).toString()).apply();
    }
    private void notifyChapter(JSONObject work,String number,String chapter)throws JSONException{
        NotificationManager nm=getSystemService(NotificationManager.class);
        if(nm==null||!nm.areNotificationsEnabled())return;
        nm.createNotificationChannel(new NotificationChannel("updates","Новые главы",NotificationManager.IMPORTANCE_DEFAULT));
        String id=work.getString("id");
        Intent open=new Intent(this,Reader.class).setAction("ru.shelf.reader.WATCH_CHAPTER")
            .setData(android.net.Uri.parse("https://mangadex.org/chapter/"+chapter)).putExtra("work",id)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent tap=PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        nm.notify(id,73,new Notification.Builder(this,"updates").setSmallIcon(android.R.drawable.ic_dialog_info)
            .setContentTitle(work.getString("title")).setContentText("Новая русская глава · "+number)
            .setGroup("chapters").setContentIntent(tap).setAutoCancel(true).build());
    }
    @Override public boolean onStartJob(JobParameters args){running=queue.submit(()->check(args));return true;}
    @Override public boolean onStopJob(JobParameters args){if(running!=null)running.cancel(true);return true;}
    @Override public void onDestroy(){queue.shutdownNow();super.onDestroy();}
}
