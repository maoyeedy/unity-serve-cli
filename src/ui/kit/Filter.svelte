<!-- sync-kit sha256:1107ddb7d853cdc629be7ff880c039fe7b04e2af4a3f4eb28826e500d625114c from unity-farm/design/kit/svelte/Filter.svelte; edit there, then sync -->
<script lang="ts">
  interface Props {
    value: string;
    onchange: (value: string) => void;
    /** "Filter <things>"; add "(Ctrl+F)" on the main list. */
    placeholder: string;
    /** The filter of the main list: Ctrl+F focuses it. */
    main?: boolean;
    disabled?: boolean;
    /** Where the focus goes on Escape when the field is empty; it is blurred without one. */
    onleave?: () => void;
    /** Down arrow, to move on into the list. */
    ondown?: () => void;
  }

  let { value, onchange, placeholder, main = false, disabled = false, onleave, ondown }: Props = $props();

  let input: HTMLInputElement | undefined = $state();

  $effect(() => {
    if (!main) return;
    const onshortcut = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.key.toLowerCase() !== "f") return;
      if (!input || input.disabled) return;
      // A modal dialog owns the keyboard.
      const dialog = document.querySelector("dialog:modal");
      if (dialog && !dialog.contains(input)) return;
      e.preventDefault();
      input.focus();
      input.select();
    };
    document.addEventListener("keydown", onshortcut);
    return () => document.removeEventListener("keydown", onshortcut);
  });

  function onkeydown(e: KeyboardEvent): void {
    if (e.key === "ArrowDown" && ondown) {
      e.preventDefault();
      ondown();
      return;
    }
    if (e.key !== "Escape") return;
    // This press is used up: a dialog or the app must not also act on it.
    e.preventDefault();
    e.stopPropagation();
    if (value) onchange("");
    else if (onleave) onleave();
    else input?.blur();
  }

  function clear(): void {
    onchange("");
    input?.focus();
  }
</script>

<label class="k-search"
  ><span class="k-icon" aria-hidden="true"
    ><svg viewBox="0 0 256 256"
      ><path
        d="M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z"
      /></svg
    ></span
  ><input
    bind:this={input}
    type="text"
    {placeholder}
    aria-label={placeholder}
    {value}
    {disabled}
    oninput={(e) => onchange(e.currentTarget.value)}
    {onkeydown}
  />{#if value}<button type="button" class="k-btn is-ghost is-icon" aria-label="Clear Filter" title="Clear Filter" onclick={clear}
      ><span class="k-icon" aria-hidden="true"
        ><svg viewBox="0 0 256 256"
          ><path
            d="M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66a8,8,0,0,1,11.32-11.32L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z"
          /></svg
        ></span
      ></button
    >{/if}</label
>
