<!-- The street sign across the top: the name (home), the table's code in a room, and Settings. -->
<script lang="ts">
  import { t } from '../lib/i18n.svelte';
  import Logo from './Logo.svelte';
  import Settings from './Settings.svelte';

  let { code }: { code: string | null } = $props();

  let settingsOpen = $state(false);
  let button: HTMLElement | undefined = $state();

  function closeSettings() {
    settingsOpen = false;
    // Focus goes back where it came from.
    button?.focus();
  }
</script>

<header class="bar">
  <a class="home" href="/" aria-label="Skibbo"><Logo /></a>
  <div class="end">
    {#if code}
      <span class="code" aria-label="{t('code')} {code}">{code}</span>
    {/if}
    <!-- A real <button> sits inside the element: Enter and Space reach this handler as a click. -->
    <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
    <ewo-settings-button bind:this={button} onclick={() => (settingsOpen = true)}></ewo-settings-button>
  </div>
</header>

<Settings open={settingsOpen} onclose={closeSettings} />

<style>
  .bar {
    position: sticky;
    top: 0;
    z-index: 20;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: var(--bar-h);
    /* On a wide monitor its content lines up with the page's column, not with the screen's edges. */
    padding: env(safe-area-inset-top, 0px) max(var(--gutter), (100% - var(--page)) / 2 + var(--gutter)) 0;
    background: var(--navy);
    box-shadow: inset 0 -3px 0 var(--navy), inset 0 -4.5px 0 rgb(255 255 255 / 0.85);
    color: #ffffff;
    --ewo-fg: #ffffff;
    --ewo-fg-2: #ffffff;
    --ewo-fill-2: rgb(255 255 255 / 0.14);
  }
  /* A flex box, so the logo is centred in the bar; as a line box it stood on its baseline, high. */
  .home {
    display: flex;
    text-decoration: none;
  }
  .end {
    display: flex;
    align-items: center;
    gap: 10px;
  }
  .code {
    padding: 5px 9px 4px;
    border-radius: 4px;
    background: rgb(255 255 255 / 0.16);
    color: #ffffff;
    font: 700 17px/1 var(--face);
    letter-spacing: 0.16em;
  }
</style>
