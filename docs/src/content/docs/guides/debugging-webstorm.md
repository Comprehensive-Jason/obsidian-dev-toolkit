---
title: Debugging in WebStorm
description: Attach WebStorm to the Obsidian renderer and pause on breakpoints in your plugin's TypeScript, using the esbuild development source maps.
---

WebStorm attaches to a running Chromium renderer through its **Attach to Node.js/Chrome** run/debug configuration, which speaks the Chrome DevTools Protocol. Start Obsidian with its debugging endpoint and run the development build first, as [Debugging plugins](/obsidian-dev-toolkit/guides/debugging/) describes. The [VS Code page](/obsidian-dev-toolkit/guides/debugging-vscode/) covers the same workflow in VS Code.

This page was checked in WebStorm 2026.1.3 against Obsidian 1.15.1 and a development build of a test plugin: the configuration attached to the vault's renderer, and breakpoints in TypeScript bound and paused, in a command callback and in `onload()`.

## What WebStorm attaches to

With Obsidian started by `npx start-obsidian-for-debugging`, `http://127.0.0.1:9222/json/list` lists the targets on the port. In Obsidian 1.15 it lists one `page` target per window and, beside them, `worker` targets with an empty title and URL:

```text
page    New tab - My dev vault - Obsidian 1.15.1    app://obsidian.md/index.html
worker
worker
```

The `page` is the renderer your plugin runs in, and its title names the vault. Before a vault is open, the only page is `app://obsidian.md/starter.html`, the vault chooser, and your plugin is not loaded there yet. With one vault window open, the configuration below attaches to that window's `page`, not to a `worker`.

Your plugin's bundle appears in that renderer as a script named `plugin:<manifest id>`, evaluated from `main.js` with its source map inline as a `data:` URL. The map's `sources` are `app://obsidian.md/plugin:<package name>/<project-relative path>` and it carries `sourcesContent`. WebStorm matches those sources to the files of your project by themselves: no URL mapping is needed.

## Create the attach configuration

1. Choose **Run | Edit Configurations**, click the add button and pick **Attach to Node.js/Chrome**.
2. Set **Host** to `127.0.0.1` and **Port** to the renderer port: `9222` by default. The configuration's own default, `9229`, is Node's inspector port, which Obsidian does not open. For another port, start Obsidian with `npx start-obsidian-for-debugging --port=9333` and enter `9333` here.
3. Leave **Remote URLs of local files** empty. A breakpoint in your TypeScript binds without a mapping, and a mapping to the debugging endpoint's `http://` address does not change that.
4. Turn on **Reconnect automatically** if you restart Obsidian often; it re-attaches when the endpoint comes back.

Save it under a name such as `Attach to Obsidian`. To share it, tick **Store as project file**. The whole configuration is the port:

```xml
<component name="ProjectRunConfigurationManager">
  <configuration default="false" name="Attach to Obsidian" type="ChromiumRemoteDebugType" factoryName="Chromium Remote" port="9222">
    <method v="2" />
  </configuration>
</component>
```

To add it to a project by hand, save that as `.idea/runConfigurations/Attach_to_Obsidian.xml`, with your port.

The JetBrains references for these fields are [Attach to Node.js/Chrome](https://www.jetbrains.com/help/webstorm/run-debug-configuration-node-js-remote-debug.html), [Debugging JavaScript in Chrome](https://www.jetbrains.com/help/webstorm/debugging-javascript-in-chrome.html) and [Configuring the JavaScript debugger](https://www.jetbrains.com/help/webstorm/configuring-javascript-debugger.html). JetBrains does not document Obsidian or Electron renderers specifically.

## Attach and pause

Select **Attach to Obsidian** and click **Debug**. The **Debug** tool window (**Alt+5**) opens with **Console**, **Elements** and **Scripts** tabs; its tab is named after the configuration, not after the target. Once it has attached, the **Console** tab shows the messages Obsidian already logged, such as the `Obsidian Developer Console` banner, and each message from your plugin links to its TypeScript line, for example `main.ts:13`. That tells you that you are attached to the vault's renderer and that the source map is read. To check the target directly, enter `document.title` in the console: it prints the window title, which names the vault.

Set a breakpoint inside a command callback in your TypeScript and run that command in Obsidian. WebStorm pauses on that line of your `.ts` file, and the **Threads & Variables** tab shows its locals.

To debug `onload()`, attach first, set the breakpoint, then disable and enable the plugin in **Settings → Community plugins**, or let the development build's reload do it. Code that already ran before you attached cannot be paused. Each reload evaluates the bundle again as a new script, and the breakpoint binds to it again.

With several vault windows open, each is its own `page` target. Check with `document.title` that you are attached to the one showing your development vault.

## Diagnose a breakpoint that does not bind

1. Check the port: `http://127.0.0.1:<port>/json/list` must list an Obsidian `page`. A configuration left on `9229` reaches nothing.
2. Check that the plugin is loaded in that vault: the renderer must have a `plugin:<manifest id>` script, which only appears once the plugin is enabled. The plugin's console messages link to `.ts` lines once it is.
3. Check that the deployed `main.js` is the latest development build, from `npm run dev` with `OBSIDIAN_CONFIG_FOLDER` pointing at this vault. Its inline map lists your `src/` files in `sources`; a production bundle's compact map does not.
4. Toggle **Disable Source Maps** in the **Debug** tool window's toolbar off: with source maps disabled, WebStorm shows only the generated `main.js`.
5. Reload the plugin after attaching, then run the code again; see the `onload()` note above.

## See also

- [Debugging plugins](/obsidian-dev-toolkit/guides/debugging/): starting Obsidian with the endpoint, the development build and the source paths.
- [Debugging in VS Code](/obsidian-dev-toolkit/guides/debugging-vscode/).
