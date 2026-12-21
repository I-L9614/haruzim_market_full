package il.haruzim.manager;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

public final class OrderNotificationDismissReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context, Intent intent) {
        HaruzimMessagingService.syncGroupSummary(context);
    }
}
