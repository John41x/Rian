import { registerRootComponent } from "expo";

import App from "./App";
// Android can start the app just to hand it a position, so the task is set up before anything.
import "./src/recorder";

registerRootComponent(App);
