package ru.shelf.reader;

import android.app.job.*;
import android.content.*;
import java.util.concurrent.*;
import org.json.JSONObject;

public final class ReleaseCheckJob extends JobService {
    private static final int ID=128810;
    private static final ExecutorService queue=Executors.newSingleThreadExecutor();
    private Future<?> running;
    static void schedule(Context context){
        JobScheduler jobs=(JobScheduler)context.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if(jobs.getPendingJob(ID)!=null)return;
        jobs.schedule(new JobInfo.Builder(ID,new ComponentName(context,ReleaseCheckJob.class))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).setPeriodic(ReleaseClient.DAY).build());
    }
    @Override public boolean onStartJob(JobParameters args){
        SharedPreferences state=ReleaseClient.prefs(this);
        String repo=state.getString("repo","");
        if(!ReleaseClient.repository(repo)||System.currentTimeMillis()-state.getLong("attempt",0)<ReleaseClient.DAY)return false;
        running=queue.submit(()->{
            try{
                JSONObject info=ReleaseClient.check(this,repo);
                if(repo.equals(state.getString("repo","")))state.edit().putString("latest",info.toString()).apply();
            }catch(Exception ignored){}
            if(!Thread.currentThread().isInterrupted())jobFinished(args,false);
        });
        return true;
    }
    @Override public boolean onStopJob(JobParameters args){
        if(running!=null)running.cancel(true);
        return false;
    }
}
