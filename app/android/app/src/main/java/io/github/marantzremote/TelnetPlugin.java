package io.github.marantzremote;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Minimal line-oriented TCP client used to talk to the receiver's Telnet control
 * port directly from the phone (no proxy, no CORS).
 *
 * JS API: connect({host, port, timeoutMs}), send({data}), disconnect()
 * Events: "line" {line}, "closed" {error?}
 */
@CapacitorPlugin(name = "Telnet")
public class TelnetPlugin extends Plugin {

    private final ExecutorService writer = Executors.newSingleThreadExecutor();
    private final Object lock = new Object();
    private Socket socket;
    private Thread reader;

    @PluginMethod
    public void connect(PluginCall call) {
        final String host = call.getString("host");
        final int port = call.getInt("port", 23);
        final int timeout = call.getInt("timeoutMs", 4000);
        if (host == null || host.isEmpty()) {
            call.reject("host is required");
            return;
        }

        new Thread(() -> {
            closeSocket(false);
            Socket s = new Socket();
            try {
                s.setTcpNoDelay(true);
                s.setKeepAlive(true);
                s.connect(new InetSocketAddress(host, port), timeout);
            } catch (IOException e) {
                try { s.close(); } catch (IOException ignored) { }
                call.reject("Cannot connect to " + host + ":" + port + " (" + e.getMessage() + ")");
                return;
            }
            synchronized (lock) {
                socket = s;
                reader = new Thread(() -> readLoop(s), "telnet-reader");
                reader.start();
            }
            call.resolve();
        }, "telnet-connect").start();
    }

    @PluginMethod
    public void send(PluginCall call) {
        final String data = call.getString("data");
        if (data == null) {
            call.reject("data is required");
            return;
        }
        final Socket s;
        synchronized (lock) {
            s = socket;
        }
        if (s == null || s.isClosed()) {
            call.reject("Not connected");
            return;
        }
        writer.execute(() -> {
            try {
                OutputStream out = s.getOutputStream();
                out.write((data + "\r").getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
                call.resolve();
            } catch (IOException e) {
                call.reject("Send failed: " + e.getMessage());
                closeSocket(true, e.getMessage());
            }
        });
    }

    /**
     * Send one Telnet-syntax command through the receiver's HTTP interface
     * (GET /goform/formiPhoneAppDirect.xml?CMD), which works while the Telnet slot is taken.
     * Implemented on a raw socket so no cleartext-HTTP exception is needed in the manifest.
     * Resolves with { status }.
     */
    @PluginMethod
    public void httpCommand(PluginCall call) {
        final String host = call.getString("host");
        final int port = call.getInt("port", 80);
        final String command = call.getString("command");
        if (host == null || host.isEmpty() || command == null || command.isEmpty()) {
            call.reject("host and command are required");
            return;
        }
        new Thread(() -> {
            try (Socket s = new Socket()) {
                s.connect(new InetSocketAddress(host, port), 3000);
                s.setSoTimeout(3000);
                String path = "/goform/formiPhoneAppDirect.xml?" + java.net.URLEncoder.encode(command, "UTF-8").replace("+", "%20");
                String request = "GET " + path + " HTTP/1.0\r\nHost: " + host + "\r\nConnection: close\r\n\r\n";
                OutputStream out = s.getOutputStream();
                out.write(request.getBytes(StandardCharsets.ISO_8859_1));
                out.flush();
                // Read the status line ("HTTP/1.1 200 OK"), then drain the rest.
                InputStream in = s.getInputStream();
                StringBuilder statusLine = new StringBuilder();
                int c;
                while ((c = in.read()) != -1 && c != '\n') statusLine.append((char) c);
                byte[] sink = new byte[1024];
                while (in.read(sink) != -1) { /* drain */ }
                String[] parts = statusLine.toString().trim().split(" ");
                int status = parts.length > 1 ? Integer.parseInt(parts[1]) : 0;
                JSObject ret = new JSObject();
                ret.put("status", status);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("HTTP command failed: " + e.getMessage());
            }
        }, "telnet-http").start();
    }

    @PluginMethod
    public void disconnect(PluginCall call) {
        closeSocket(false);
        call.resolve();
    }

    /**
     * The app left the foreground (home button, app switcher, or on its way to being closed or
     * killed). The receiver accepts a single Telnet client and refuses others while one is
     * connected, so the socket must never outlive the visible app. The JS side reconnects on
     * resume. This runs even if the WebView did not get the chance to disconnect itself.
     */
    @Override
    protected void handleOnStop() {
        closeSocket(false);
    }

    @Override
    protected void handleOnDestroy() {
        closeSocket(false);
        writer.shutdownNow();
    }

    private void readLoop(Socket s) {
        String error = null;
        StringBuilder line = new StringBuilder();
        byte[] buf = new byte[1024];
        try {
            InputStream in = s.getInputStream();
            int n;
            while ((n = in.read(buf)) != -1) {
                for (int i = 0; i < n; i++) {
                    char c = (char) (buf[i] & 0xff);
                    if (c == '\r' || c == '\n') {
                        emitLine(line);
                    } else {
                        line.append(c);
                    }
                }
            }
            emitLine(line);
        } catch (IOException e) {
            error = e.getMessage();
        }
        // Only report if this socket is still the current one (not replaced / closed on purpose)
        boolean current;
        synchronized (lock) {
            current = socket == s;
            if (current) socket = null;
        }
        try { s.close(); } catch (IOException ignored) { }
        if (current) {
            JSObject ev = new JSObject();
            ev.put("error", error != null ? error : "Connection closed by receiver");
            notifyListeners("closed", ev);
        }
    }

    private void emitLine(StringBuilder line) {
        String text = line.toString().trim();
        line.setLength(0);
        if (text.isEmpty()) return;
        JSObject ev = new JSObject();
        ev.put("line", text);
        notifyListeners("line", ev);
    }

    private void closeSocket(boolean notify) {
        closeSocket(notify, null);
    }

    private void closeSocket(boolean notify, String error) {
        Socket s;
        synchronized (lock) {
            s = socket;
            socket = null;
        }
        if (s == null) return;
        try { s.close(); } catch (IOException ignored) { }
        if (notify) {
            JSObject ev = new JSObject();
            ev.put("error", error != null ? error : "Connection closed");
            notifyListeners("closed", ev);
        }
    }
}
