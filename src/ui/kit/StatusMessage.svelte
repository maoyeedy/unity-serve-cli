<!-- sync-kit sha256:1d87c51292091aa3983baf62cf9337b9e297e11e185465f7091887895fd4f6e6 from unity-farm/design/kit/svelte/StatusMessage.svelte; edit there, then sync -->
<script module lang="ts">
  export interface Status {
    /** No full stop on one statement. */
    text: string;
    kind?: "ok" | "warn" | "err";
    undo?: () => void;
    /** Milliseconds on screen; 0 stays. 5000 by default. */
    timeout?: number;
  }
</script>

<script lang="ts">
  interface Props {
    /** A new object restarts the timeout. */
    message: Status | null;
    onclear: () => void;
  }

  let { message, onclear }: Props = $props();

  $effect(() => {
    const timeout = message ? (message.timeout ?? 5000) : 0;
    if (!timeout) return;
    const timer = setTimeout(() => onclear(), timeout);
    return () => clearTimeout(timer);
  });

  function undo(): void {
    const run = message?.undo;
    onclear();
    run?.();
  }
</script>

<span class={["k-status-msg", message?.kind && `is-${message.kind}`]} role="status"
  >{#if message}<span title={message.text}>{message.text}</span>{#if message.undo}<button type="button" class="k-btn is-ghost" onclick={undo}
        >Undo (Ctrl+Z)</button
      >{/if}{/if}</span
>
