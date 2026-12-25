<!-- sync-kit sha256:dcae9ddd2c3956c3deab3bc650a3951d37c8869cebd8fad25eb7373a1f5f3542 from unity-farm/design/kit/svelte/Dialog.svelte; edit there, then sync -->
<script lang="ts">
  import { type Snippet, tick } from "svelte";

  interface Props {
    open: boolean;
    title: string;
    /** Close, Cancel and Escape all call this. */
    onclose: () => void;
    wide?: boolean;
    /** The main action is is-caution: focus starts on Cancel. */
    caution?: boolean;
    /** "Close" or "Done" where nothing is pending. */
    cancelLabel?: string;
    /** While true it cannot be closed, as during a write. */
    locked?: boolean;
    /** A change moves the focus to the start again, for a dialog with steps. */
    step?: string;
    /** For a dialog that holds a canvas and needs its own size. */
    class?: string;
    children: Snippet;
    /** Main action first, then others; Cancel is added after them. */
    actions?: Snippet;
  }

  let {
    open,
    title,
    onclose,
    wide = false,
    caution = false,
    cancelLabel = "Cancel",
    locked = false,
    step,
    class: extra,
    children,
    actions,
  }: Props = $props();

  const id = $props.id();
  let dialog: HTMLDialogElement | undefined = $state();

  function focusStart(): void {
    if (!dialog) return;
    const field = dialog.querySelector<HTMLElement>(
      ".k-dialog-body :is(input:checked, input:not([type=radio]), input, textarea, .k-select):not(:disabled)",
    );
    const cancel = dialog.querySelector<HTMLElement>("[data-cancel]");
    const main = dialog.querySelector<HTMLElement>(".k-actionbar .k-btn:not(:disabled)");
    ((caution ? cancel : (field ?? main)) ?? dialog).focus();
  }

  $effect(() => {
    if (!open || !dialog) return;
    const element = dialog;
    const opener = document.activeElement as HTMLElement | null;
    element.showModal();
    return () => {
      element.close();
      if (opener?.isConnected) opener.focus();
    };
  });

  $effect(() => {
    if (!open || !dialog) return;
    void step;
    void tick().then(focusStart);
  });

  function cancel(): void {
    if (!locked) onclose();
  }
</script>

<!-- A second Escape closes without "cancel", so the key itself is stopped while locked. -->
<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<dialog
  bind:this={dialog}
  class={["k-dialog", wide && "is-wide", extra]}
  aria-labelledby="{id}-title"
  tabindex="-1"
  onkeydown={(e) => {
    if (e.key === "Escape" && locked) e.preventDefault();
  }}
  oncancel={(e) => {
    e.preventDefault();
    cancel();
  }}
  onclose={() => {
    if (open && !dialog?.open) onclose();
  }}
>
  {#if open}
    <div class="k-panebar">
      <h2 class="k-title" id="{id}-title">{title}</h2>
      <button type="button" class="k-btn is-ghost is-icon" aria-label="Close" title="Close" disabled={locked} onclick={cancel}
        ><span class="k-icon" aria-hidden="true"
          ><svg viewBox="0 0 256 256"
            ><path
              d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66a8,8,0,0,1,11.32-11.32L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"
            /></svg
          ></span
        ></button
      >
    </div>
    <div class="k-dialog-body">{@render children()}</div>
    <div class="k-actionbar">
      {@render actions?.()}
      <button type="button" class="k-btn" data-cancel disabled={locked} onclick={cancel}>{cancelLabel}</button>
    </div>
  {/if}
</dialog>
