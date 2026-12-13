package com.hikashop.app;

import android.content.Context;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.os.ParcelFileDescriptor;
import android.print.PageRange;
import android.print.PrintAttributes;
import android.print.PrintDocumentAdapter;
import android.print.PrintManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// window.print() does nothing in an Android WebView: hand the page to the system print dialog,
// which also offers Save as PDF. The call ends when the dialog is done, so the page can keep its
// print layout until then.
@CapacitorPlugin(name = "Printer")
public class PrintPlugin extends Plugin {

    @PluginMethod
    public void print(PluginCall call) {
        String name = call.getString("name", "HikaShop");
        getActivity().runOnUiThread(() -> {
            PrintManager manager = (PrintManager) getContext().getSystemService(Context.PRINT_SERVICE);
            if (manager == null) {
                call.reject("Printing is not available on this device.", "unavailable");
                return;
            }
            PrintDocumentAdapter page = getBridge().getWebView().createPrintDocumentAdapter(name);
            manager.print(name, new Finished(page, call), new PrintAttributes.Builder().build());
        });
    }

    // The WebView's own adapter, telling the call when the print dialog lets go of it.
    private static final class Finished extends PrintDocumentAdapter {
        private final PrintDocumentAdapter page;
        private final PluginCall call;

        Finished(PrintDocumentAdapter page, PluginCall call) {
            this.page = page;
            this.call = call;
        }

        @Override
        public void onStart() {
            page.onStart();
        }

        @Override
        public void onLayout(PrintAttributes oldAttributes, PrintAttributes newAttributes, CancellationSignal cancel, LayoutResultCallback callback, Bundle extras) {
            page.onLayout(oldAttributes, newAttributes, cancel, callback, extras);
        }

        @Override
        public void onWrite(PageRange[] pages, ParcelFileDescriptor destination, CancellationSignal cancel, WriteResultCallback callback) {
            page.onWrite(pages, destination, cancel, callback);
        }

        @Override
        public void onFinish() {
            page.onFinish();
            call.resolve();
        }
    }
}
