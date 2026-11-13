// Config for the Remotion CLI / Studio only. pipeline/render.ts passes the same
// options explicitly because the config file is not read by SSR APIs.
import {Config} from '@remotion/cli/config';

Config.setVideoImageFormat('jpeg');
Config.setOverwriteOutput(true);
// Three.js needs a real GL backend; the default renderer breaks WebGL.
Config.setChromiumOpenGlRenderer('angle');
Config.setEntryPoint('remotion/src/index.ts');
