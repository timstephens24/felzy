import com.timstephens24.felzy.playback.AmbientLightingShader;
import java.nio.file.*;
class ExportAmbient {
    public static void main(String[] args) throws Exception {
        Files.writeString(Path.of(args[0]), AmbientLightingShader.INSTANCE.getSource());
    }
}
