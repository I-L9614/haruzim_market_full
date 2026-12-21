package il.haruzim.manager;

import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;

public final class HaruzimMessagingService extends FirebaseMessagingService {
    static final String ORDER = "il.haruzim.manager.ORDER", OPEN_ORDERS="il.haruzim.manager.OPEN_ORDERS", CHANNEL = "haruzim_orders";
    private static final String GROUP="haruzim_live_orders", SUMMARY_TAG="orders-summary", REAL_TAG="order:";
    private static final int ALERT_ID=1;

    static void readOrder(Context context,String order) {
        if (!validOrder(order)) return;
        NotificationManagerCompat.from(context).cancel(REAL_TAG+order,ALERT_ID);
        syncGroupSummary(context);
    }
    static void syncGroupSummary(Context context) {
        if (Build.VERSION.SDK_INT<24) return;
        NotificationManager service=context.getSystemService(NotificationManager.class);
        int count=0;
        for (android.service.notification.StatusBarNotification n:service.getActiveNotifications())
            if (n.getTag()!=null && n.getTag().startsWith(REAL_TAG)) count++;
        NotificationManagerCompat manager=NotificationManagerCompat.from(context);
        if (count<2) { manager.cancel(SUMMARY_TAG,ALERT_ID); return; }
        if (!manager.areNotificationsEnabled()) return;
        Intent list=new Intent(context,MainActivity.class).setAction("il.haruzim.manager.ORDERS_LIST")
            .putExtra(OPEN_ORDERS,true).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent click=PendingIntent.getActivity(context,0,list,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        try { manager.notify(SUMMARY_TAG,ALERT_ID,new NotificationCompat.Builder(context,CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_haruzim).setContentTitle("הזמנות חדשות בחרוזים").setContentText(count+" הזמנות · לפתיחת הרשימה")
            .setContentIntent(click).setAutoCancel(true).setOnlyAlertOnce(true).setGroup(GROUP).setGroupSummary(true)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN).build()); }
        catch (SecurityException ignored) { }
    }
    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences("orders-push",MODE_PRIVATE); }
    static void bind(Context c,String audience) {
        if (!audience.equals(prefs(c).getString("audience",""))) NotificationManagerCompat.from(c).cancelAll();
        prefs(c).edit().putString("audience",audience).apply();
    }
    static void bindQa(Context c,String audience) { prefs(c).edit().putString("qaAudience",audience).apply(); }
    static boolean validOrder(String id) { return id != null && id.matches("[0-9a-fA-F]{24}"); }
    @Override public void onMessageReceived(RemoteMessage message) {
        Map<String,String> data = message.getData();
        String audience=prefs(this).getString("audience",""), type=data.get("type"), order=data.get("orderId");
        boolean test="test".equals(type), qa=BuildConfig.PRIVATE_QA && "qa".equals(type);
        if (qa) {
            if (!"000000000000000000000042".equals(order)) return;
            audience=prefs(this).getString("qaAudience", "");
        }
        if (audience.isEmpty() || !audience.equals(data.get("audience"))) return;
        if (!test && !qa && (!"order".equals(type) || !validOrder(order))) return;
        NotificationManagerCompat notifications=NotificationManagerCompat.from(this);
        if (!notifications.areNotificationsEnabled()) return;
        if (Build.VERSION.SDK_INT >= 26) getSystemService(NotificationManager.class)
            .createNotificationChannel(new NotificationChannel(CHANNEL,"הזמנות חרוזים",NotificationManager.IMPORTANCE_HIGH));
        String tag = test ? "test" : qa ? "qa:"+order : REAL_TAG+order;
        Intent open=new Intent(this,MainActivity.class).setAction("il.haruzim.manager.OPEN."+tag)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP|Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (qa) open.setClassName(this,"il.haruzim.manager.QaActivity");
        if (!test) open.putExtra(ORDER,order);
        PendingIntent tap=PendingIntent.getActivity(this,0,open,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT);
        NotificationCompat.Builder notification=new NotificationCompat.Builder(this,CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_haruzim).setAutoCancel(true).setContentIntent(tap)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setPriority(NotificationCompat.PRIORITY_HIGH)
            .setDefaults(NotificationCompat.DEFAULT_SOUND|NotificationCompat.DEFAULT_VIBRATE)
            .setContentTitle(test ? "התראת בדיקה · ניהול חרוזים" : qa ? "הזמנת בדיקה · חרוזים" : "התקבלה הזמנה חדשה")
            .setContentText(test ? "התראות חרוזים פעילות במכשיר הזה" : qa ? "הזמנה 42 · בדיקה בלבד · לחצו לפתיחה" : "הזמנה מס׳ " + order.substring(16) + " · לחצו לפתיחה");
        if (!test && !qa && Build.VERSION.SDK_INT>=24) {
            Intent dismissed=new Intent(this,OrderNotificationDismissReceiver.class).setAction("il.haruzim.manager.ORDER_DISMISSED."+order);
            notification.setGroup(GROUP).setGroupAlertBehavior(NotificationCompat.GROUP_ALERT_CHILDREN)
                .setDeleteIntent(PendingIntent.getBroadcast(this,0,dismissed,PendingIntent.FLAG_IMMUTABLE|PendingIntent.FLAG_UPDATE_CURRENT));
        }
        try { notifications.notify(tag,ALERT_ID,notification.build()); if (!test && !qa) syncGroupSummary(this); }
        catch (SecurityException ignored) { }
    }
}
