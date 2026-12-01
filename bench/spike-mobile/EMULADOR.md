# Emulador Android para o marco T

Como subir o aparelho virtual, servir a página do computador para o Chrome dele e recolher o resultado — com os comandos exatos usados em 2026-11-21 (atividade `T-07` do [roadmap](../../ROADMAP.md#mt)). Todo o resto do marco T usa este procedimento.

> **O que o emulador mede.** Se funciona no Chrome para Android, quanto baixa, quanta memória usa, e a comparação entre motores no mesmo ambiente. **Não** mede latência de celular: o processador é o do computador (x86_64) e a GPU é emulada. Toda latência medida aqui é indicativa.
>
> **No Mac mini** (arm64), o mesmo procedimento com as ferramentas do SDK, um aparelho virtual dedicado e os resultados da `T-08`: [MACMINI.md, seção 7](MACMINI.md#7-emulador-android-no-mac-t-08).

## 1. Ambiente registrado

| Item | Valor **[MEDIDO em 2026-11-21]** |
|---|---|
| Computador | Windows 11 Home 10.0.26200; aceleração WHPX |
| Emulador | Android Emulator 37.2.13.0 (build 16740729) |
| Aparelho virtual | `jev_playstore_36` (Pixel 6, `google_apis_playstore`, x86_64, 4 GB de RAM) |
| Imagem | `google/sdk_gphone64_x86_64/emu64xa:16/BE2A.250530.026.D1/13818094:user/release-keys` |
| Android | 16 (API 36) |
| Chrome | **133.0.6943.137**, o que vem na imagem |
| Núcleos e memória vistos pela página | `hardwareConcurrency` 4; `deviceMemory` 4 |

**O Chrome não foi atualizado.** A Play Store pede uma conta Google, e o aparelho virtual não tem nenhuma (`dumpsys account` → `Accounts: 0`); entrar com a conta do dono exige a credencial dele. Fica como **pendência externa**: com uma conta no emulador, atualizar o Chrome pela Play Store e repetir as medições. Até lá, os resultados valem para o Chrome 133.

## 2. Preparar (uma vez)

A imagem de sistema do Android 36 tinha sido removida do SDK; os aparelhos virtuais continuavam lá. Reinstalação, como a skill `android-agent-skill` prevê:

```powershell
$env:JAVA_HOME = "C:\Program Files\Microsoft\jdk-21.0.13.21-hotspot"
& "$env:LOCALAPPDATA\Android\Sdk\cmdline-tools\latest\bin\sdkmanager.bat" --install "system-images;android-36;google_apis_playstore;x86_64"
```

No computador, na raiz do repositório:

```bash
python bench/spike-mobile/fetch-models.py     # modelos fixados, conferidos por SHA-256 (só para a página de teste)
cd bench/spike-mobile && npm ci --ignore-scripts && cd -
node bench/spike-mobile/serve.mjs              # http://localhost:8377 — deixe rodando
```

## 3. Subir o emulador

**GPU por software** (a configuração do aparelho, `hw.gpu.mode=swiftshader_indirect`) — é o padrão da skill quando não há janela:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Agent-Skills\android-agent-skill\scripts\android.ps1" avd start -Name jev_playstore_36
```

A skill executa `emulator -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -no-window -gpu swiftshader_indirect` e espera `sys.boot_completed=1`.

**GPU do computador** (`-gpu host`), com janela:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$HOME\Agent-Skills\android-agent-skill\scripts\android.ps1" avd stop
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -gpu host
```

## 4. Abrir uma página e recolher o resultado

```bash
export MSYS_NO_PATHCONV=1   # só no Git Bash: impede que /data/local/tmp vire um caminho do Windows
node bench/spike-mobile/run-android.mjs --result 2026-11-21-emulador-probe-swiftshader-sem-flags \
     --path "/probe.html?name=2026-11-21-emulador-probe-swiftshader-sem-flags" --flags ""
```

O `run-android.mjs`:

1. apaga os dados do Chrome (`pm clear com.android.chrome`; `--keep-data` desliga): o Chrome do Android **restaura as abas da sessão anterior**, e em 2026-11-21 páginas de execuções antigas voltaram a rodar ao lado da execução medida, regravaram resultados antigos e se acumularam até o Android do emulador parar de responder. Com os dados apagados, cada execução é também uma primeira visita de verdade (sem cache);
2. marca o Chrome como app de depuração (`am set-debug-app --persistent com.android.chrome`), o que faz o Chrome ler `/data/local/tmp/chrome-command-line`;
3. grava nesse arquivo `--disable-fre --no-default-browser-check --no-first-run` (pula a tela de boas-vindas) e as flags pedidas em `--flags`;
4. faz `adb reverse tcp:8377 tcp:8377`: no emulador, `http://localhost:8377` é o servidor do computador — e `localhost` é **contexto seguro**, que a Decisions API e o isolamento de origem exigem (`10.0.2.2` não seria);
5. reinicia o Chrome e abre a página com `am start -a android.intent.action.VIEW`;
6. espera a página postar o JSON em `bench/results/` e acrescenta `device` (imagem, versão do Chrome, flags, linha de comando do emulador) e `androidMemory` (PSS de cada processo do Chrome, de `dumpsys meminfo --package com.android.chrome`, a cada 5 s). Se a página não postar no prazo, grava a falha com a última etapa que ela reportou.

A amostragem é só do Chrome e espaçada para pesar pouco no aparelho durante a medição.

O aviso de notificações que o Chrome mostra não impede a página de rodar. Para fechá-lo: `android.ps1 ui dump -Text` e `android.ps1 tap <x> <y>` em “No thanks”.

**Conferir as flags em uso.** Pelo protocolo de depuração do Chrome no aparelho:

```bash
adb -s emulator-5554 forward tcp:9223 localabstract:chrome_devtools_remote
# abra chrome://version numa aba nova via http://127.0.0.1:9223/json/new?chrome://version e leia "Command Line"
```

Em 2026-11-21 a linha de comando mostrou `--enable-unsafe-webgpu --enable-features=Vulkan` quando essas flags foram pedidas.

## 5. Resultados

Página [`probe.html`](probe.html), quatro configurações, uma execução cada **[MEDIDO]**:

| GPU do emulador | Flags do Chrome | `navigator.gpu` | `requestAdapter()` | Arquivo |
|---|---|---|---|---|
| `swiftshader_indirect` | nenhuma | existe | `null` (alto desempenho e baixo consumo) | [`…-swiftshader-sem-flags.json`](../results/2026-11-21-emulador-probe-swiftshader-sem-flags.json) |
| `swiftshader_indirect` | `--enable-unsafe-webgpu --enable-features=Vulkan` | existe | `null` | [`…-swiftshader-flags-webgpu.json`](../results/2026-11-21-emulador-probe-swiftshader-flags-webgpu.json) |
| `host` | nenhuma | existe | `null` | [`…-gpuhost-sem-flags.json`](../results/2026-11-21-emulador-probe-gpuhost-sem-flags.json) |
| `host` | `--enable-unsafe-webgpu --enable-features=Vulkan` | existe | `null` | [`…-gpuhost-flags-webgpu.json`](../results/2026-11-21-emulador-probe-gpuhost-flags-webgpu.json) |

**Não há WebGPU no Chrome deste emulador**, em nenhuma das quatro configurações. O caminho WebGPU só pode ser avaliado em aparelho real (ou no desktop).

WebAssembly, nas quatro: SIMD **sim**, SIMD relaxado **sim**, JSPI **não**, `Float16Array` **não**. Threads só com a página isolada (`?coi=1`, que faz o `serve.mjs` mandar COOP e COEP): [`…-swiftshader-coi.json`](../results/2026-11-21-emulador-probe-swiftshader-coi.json) mostra `crossOriginIsolated: true`, `SharedArrayBuffer` e threads.

**Confira a GPU em uso antes de medir.** O `avd start` da skill reaproveita um emulador que já esteja ligado — mesmo que tenha sido aberto com outra GPU. Desde 2026-11-21 o `run-android.mjs` grava em cada resultado a linha de comando do processo do emulador (`device.emulatorCommandLine`, com o `-gpu` usado), e a página registra o renderizador WebGL (`environment.webgl`): com GPU por software ele é “Android Emulator OpenGL ES Translator (Google SwiftShader)”.

## 6. Repetição

Seguindo só este arquivo, uma segunda execução — emulador reiniciado pela skill (linha de comando com `-no-window -gpu swiftshader_indirect`; renderizador WebGL SwiftShader) e a mesma sonda — chegou ao mesmo resultado: [`2026-11-21-emulador-probe-repeticao.json`](../results/2026-11-21-emulador-probe-repeticao.json).

## 7. WebGPU no emulador: Chromium x86-64 e GPU do host

Acrescentado em 2026-11-30 ([ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md)). A seção 5 continua certa para o **Chrome 133 da imagem**; com um Chromium atual e a GPU do computador, o emulador desta máquina **tem WebGPU**.

**1. O navegador.** O build oficial de desenvolvimento do Chromium para Android x86_64 sai a cada revisão no bucket público `chromium-browser-snapshots`, prefixo `AndroidDesktop_x64` (o prefixo `Android_Arm64` é ARM e o `Android`, ARM de 32 bits). Revisão usada: **1757859** (Chromium **160.0.8195.0**, de 2026-11-30; `REVISIONS` traz o Dawn `edffdfe2e088` e o ANGLE `bd9c87d854be`).

```bash
R=1757859   # ou: curl -s https://storage.googleapis.com/chromium-browser-snapshots/AndroidDesktop_x64/LAST_CHANGE
curl -sO "https://storage.googleapis.com/chromium-browser-snapshots/AndroidDesktop_x64/$R/chrome-android-desktop.zip"
unzip -o chrome-android-desktop.zip chrome-android-desktop/apks/ChromePublic.apk
adb -s emulator-5554 install -r -g chrome-android-desktop/apks/ChromePublic.apk   # pacote org.chromium.chrome, ABI x86_64
```

**2. O emulador com a GPU do host e Vulkan**, com janela (o modo usado nesta medição):

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\emulator\emulator.exe" -avd jev_playstore_36 -port 5554 -no-boot-anim -no-snapshot -accel on -netfast -no-metrics -no-audio -gpu host -feature Vulkan,GLDirectMem
```

O log do emulador confirma a GPU: `Selecting Vulkan device: NVIDIA GeForce RTX 4070 Laptop GPU` e `guestVulkanMaxApiVersion: 1.3.0`. Se o emulador parar numa janela de consentimento de relatórios de falha (de uma sessão antiga), a preferência fica em `HKCU\Software\Android Open Source Project\Emulator\set\crashReportPreference` (`2` = nunca enviar, sem perguntar).

**3. A página**, pelo mesmo executor, com `--package`:

```bash
export MSYS_NO_PATHCONV=1
node bench/spike-mobile/run-android.mjs --package org.chromium.chrome \
     --result 2026-11-30-emulador-chromium160-gpuhost-flags-webgpu \
     --path "/probe.html?name=2026-11-30-emulador-chromium160-gpuhost-flags-webgpu" \
     --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
```

**Resultados** **[MEDIDO em 2026-11-30]**:

| Chromium | GPU do emulador | Flags | `requestAdapter()` | `requestDevice()` | Arquivo |
|---|---|---|---|---|---|
| 160.0.8195.0 x86_64 | `host` (Vulkan 1.3, RTX 4070) | nenhuma | `null` | — | [`…-gpuhost-sem-flags.json`](../results/2026-11-30-emulador-chromium160-gpuhost-sem-flags.json) |
| 160.0.8195.0 x86_64 | `host` (Vulkan 1.3, RTX 4070) | `--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist` | `nvidia` / `lovelace`, nos dois `powerPreference` | sim | [`…-gpuhost-flags-webgpu.json`](../results/2026-11-30-emulador-chromium160-gpuhost-flags-webgpu.json) |

Sem flags não há adaptador; a causa provável é a lista de bloqueio de GPUs do Chrome, que o guia da WebGPU manda contornar com `enable-unsafe-webgpu` e `ignore-gpu-blocklist` **[REPORTADO: [WebGPU troubleshooting](https://developer.chrome.com/docs/web-platform/webgpu/troubleshooting-tips), consultado em 2026-11-30]**. Com elas, o adaptador traz `shader-f16`, `subgroups`, `timestamp-query`, `maxBufferSize` de 4.294.967.292 B e `maxStorageBufferBindingSize` de 2.147.483.644 B. O WebGL do mesmo Chromium é `ANGLE (NVIDIA, Vulkan 1.3.0 …)`. WebAssembly: SIMD, SIMD relaxado e JSPI sim; threads só com isolamento de origem.

**Um motor de verdade:** a página de teste com o `@johnhenry` em WebGPU (`f32`, TS-Ettin-17M) rodou 66 decisões de primeira passada e 120 quentes: p50 **6,85 ms**, p95 16,8 ms — [`2026-11-30-emulador-chromium160-gpuhost-jh-webgpu-f32-17m.json`](../results/2026-11-30-emulador-chromium160-gpuhost-jh-webgpu-f32-17m.json).

**O que isto mede e o que não mede.** É o Chrome para Android de verdade (o mesmo código do navegador, as mesmas regras de memória do Android, o Dawn sobre Vulkan), numa GPU de desktop: serve para saber se funciona, quanto baixa, quanta memória os processos usam (PSS) e para comparar motores. **Não** é latência de celular: o processador é x86 e a GPU é uma RTX 4070. Nenhum aparelho Android tem esta GPU; os limites e recursos de um celular são emulados à parte (o perfil do aparelho, [ADR 0007](../../docs/adr/0007-ambiente-de-teste-no-acer.md), decisão 4).

## 8. O laboratório de aparelho no emulador

Acrescentado em 2026-11-30 (`P-11`). O laboratório (`lab/`) roda inteiro nesta máquina, no navegador do emulador, sem o Mac mini: `lab/run-lab-android.mjs` sobe o `serve.mjs` em modo laboratório em `127.0.0.1` (o aparelho chega por `adb reverse`, e `http://localhost` é contexto seguro, sem certificado), põe o cookie do laboratório pelo protocolo de depuração (o token, feito só para a sessão, não aparece em URL, histórico nem linha de comando), abre `lab.html?auto=1` e, quando um passo mostra o botão `#go` (o download do modelo exige gesto), clica nele com ativação do usuário — o lugar do toque do dono. O PSS dos processos do navegador fica em `bench/results/<sessão>-android.json`, por passo.

```bash
node bench/spike-mobile/lab/run-lab-android.mjs --perfil harness --package org.chromium.chrome \
     --flags "--enable-unsafe-webgpu --enable-features=Vulkan --ignore-gpu-blocklist"
python3 bench/spike-mobile/lab/analyze.py <sessão>
```

O perfil `harness` roda o [harness de benchmark](../harness/README.md) com a biblioteca e com o ONNX Runtime Web (Wasm); `--apenas <tag>` e os outros perfis valem como no Mac.
