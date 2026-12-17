package com.booost.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // Without this a WebView ignores the page width that tabletViewport.ts sets to fill a tablet.
        getBridge().getWebView().getSettings().setUseWideViewPort(true);
    }
}
