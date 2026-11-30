package com.sirin.recon;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;

/**
 * Перезапуск игры с новым процессом.
 *
 * После сброса графики видеочипом WebView запрещает странице создавать WebGL
 * до перезапуска процесса приложения — обычная перезагрузка страницы получает
 * «Error creating WebGL context». Эта активность живёт в отдельном процессе
 * (":restart"): она добивает основной процесс и заново открывает игру.
 */
public class RestartActivity extends Activity {
    static final String EXTRA_PID = "main_pid";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        int pid = getIntent().getIntExtra(EXTRA_PID, -1);
        if (pid > 0 && pid != Process.myPid()) Process.killProcess(pid);
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            Intent i = new Intent(this, MainActivity.class);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            startActivity(i);
            finish();
            overridePendingTransition(0, 0);
            Runtime.getRuntime().exit(0);
        }, 350);
    }
}
