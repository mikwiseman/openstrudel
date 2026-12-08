package app.openstrudel

import android.content.Intent
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.viewModels
import androidx.lifecycle.lifecycleScope
import app.openstrudel.ui.theme.BauspielTheme
import kotlinx.coroutines.launch

class MainActivity : ComponentActivity() {
    val model: HomeViewModel by viewModels()

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        if (savedInstanceState == null) intent?.dataString?.let(model::inspectLink)
        setContent {
            BauspielTheme { OpenStrudelApp(model) }
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        intent.dataString?.let(model::inspectLink)
    }

    override fun onStop() {
        lifecycleScope.launch { model.flushDrafts() }
        super.onStop()
    }
}
