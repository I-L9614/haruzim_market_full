package il.haruzim.manager;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** Downloads a release URL the app already validated and hands the APK to Android's own
 *  installer screen. Nothing is installed silently and no browser is involved. */
final class ReleaseInstaller {
    static final String FILE_NAME = "Haruzim-Android.apk";
    private ReleaseInstaller() {}

    static boolean looksLikeApk(byte[] header) {
        return header!=null && header.length>=2 && header[0]=='P' && header[1]=='K';
    }

    static void download(MainActivity activity,String url) {
        activity.reportUpdate("downloading","0");
        Thread worker=new Thread(() -> {
            HttpURLConnection connection=null;
            File apk=new File(updateDir(activity),FILE_NAME);
            try {
                connection=(HttpURLConnection)new URL(url).openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(15000);connection.setReadTimeout(30000);
                connection.setRequestProperty("Accept","application/vnd.android.package-archive");
                if (connection.getResponseCode()!=HttpURLConnection.HTTP_OK) throw new IOException("HTTP "+connection.getResponseCode());
                long total=connection.getContentLength();
                try (InputStream input=connection.getInputStream(); FileOutputStream output=new FileOutputStream(apk)) {
                    byte[] buffer=new byte[64*1024]; long read=0; int last=-1,n;
                    while ((n=input.read(buffer))!=-1) {
                        output.write(buffer,0,n); read+=n;
                        if (total>0) {
                            int percent=(int)Math.min(99,read*100/total);
                            if (percent!=last) { last=percent; activity.reportUpdate("downloading",Integer.toString(percent)); }
                        }
                    }
                }
                byte[] header=new byte[2];
                try (InputStream check=new FileInputStream(apk)) { if (check.read(header)!=2) throw new IOException("empty download"); }
                if (!looksLikeApk(header) || apk.length()<100_000) throw new IOException("not an apk");
                activity.runOnUiThread(() -> install(activity,apk));
            } catch (Exception ignored) {
                //noinspection ResultOfMethodCallIgnored
                apk.delete();
                activity.reportUpdate("error","ההורדה לא הצליחה. בדקו את החיבור ונסו שוב.");
            } finally { if (connection!=null) connection.disconnect(); }
        },"haruzim-update");
        worker.setDaemon(true);
        worker.start();
    }

    private static File updateDir(MainActivity activity) {
        File dir=new File(activity.getCacheDir(),"updates");
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File[] old=dir.listFiles();
        if (old!=null) for (File file:old) if (!FILE_NAME.equals(file.getName())) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
        return dir;
    }

    private static void install(MainActivity activity,File apk) {
        if (Build.VERSION.SDK_INT>=Build.VERSION_CODES.O && !activity.getPackageManager().canRequestPackageInstalls()) {
            activity.reportUpdate("permission","");
            try { activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+activity.getPackageName()))); }
            catch (ActivityNotFoundException ignored) { }
            return;
        }
        Uri uri=FileProvider.getUriForFile(activity,activity.getPackageName()+".updates",apk);
        Intent intent=new Intent(Intent.ACTION_VIEW).setDataAndType(uri,"application/vnd.android.package-archive")
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION|Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.reportUpdate("installing","");
        try { activity.startActivity(intent); }
        catch (ActivityNotFoundException ignored) { activity.reportUpdate("error","לא נמצא מתקין האפליקציות בטלפון."); }
    }
}
