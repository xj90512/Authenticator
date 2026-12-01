<template>
  <a
    role="button"
    data-x-role="entry"
    v-bind:tabindex="tabindex"
    v-bind:class="{
      entry: true,
      pinnedEntry: entry.pinned,
      'no-copy': noCopy(entry.code),
      matchedEntry: matched,
      dimmed: dimmed,
      notSearched: notSearched,
    }"
    v-on:click="copyCode(entry)"
    v-on:keydown.enter="copyCode(entry)"
    v-on:contextmenu.prevent="openContext($event)"
  >
    <div class="deleteAction" v-on:click="removeEntry(entry)">
      <IconMinusCircle />
    </div>

    <div class="monogram" v-bind:style="monoStyle(entry)">
      {{ monogram(entry) }}
    </div>

    <div class="entry-text">
      <div class="issuer">{{ displayIssuer(entry) }}</div>
      <div class="account">{{ entry.account }}</div>
      <div class="issuerEdit issuerEdit-issuer">
        <input
          v-bind:placeholder="i18n.issuer"
          type="text"
          v-bind:value="entry.issuer"
          v-on:input="setEntryField(entry, 'issuer', $event.target.value)"
          v-on:keydown.stop
          v-on:change="updateIssuer(entry)"
        />
      </div>
      <div class="issuerEdit issuerEdit-account">
        <input
          v-bind:placeholder="i18n.accountName"
          type="text"
          v-bind:value="entry.account"
          v-on:input="setEntryField(entry, 'account', $event.target.value)"
          v-on:keydown.stop
          v-on:change="entry.update()"
        />
      </div>
      <div class="issuerEdit issuerEdit-host">
        <input
          v-bind:placeholder="i18n.host"
          type="text"
          v-bind:value="entry.host"
          v-on:input="setEntryField(entry, 'host', $event.target.value)"
          v-on:keydown.stop
          v-on:change="updateHost(entry)"
        />
      </div>
      <label
        v-if="
          style.isEditing &&
          entry.secret &&
          (entry.type === OTPType.hotp || entry.type === OTPType.hhex)
        "
        class="issuerEdit issuerEdit-counter"
      >
        {{ i18n.next_hotp_counter }}
        <input
          class="hotp-counter-input"
          type="text"
          inputmode="numeric"
          :disabled="style.hotpDisabled"
          :value="counterDraft ?? entry.counter"
          @input="counterDraft = $event.target.value"
          @change="saveCounter(entry, $event.target)"
          @keydown.stop
          @keydown.enter.prevent="$event.target.blur()"
          @keydown.esc.prevent="resetCounter(entry, $event.target)"
        />
      </label>
    </div>

    <div
      v-bind:class="{
        code: true,
        hotp: entry.type === OTPType.hotp || entry.type === OTPType.hhex,
        timeout: entry.period - (second % entry.period) < 5,
      }"
    >
      {{ style.isEditing ? showBulls(entry) : showCode(entry.code) }}
    </div>

    <div class="entry-actions">
      <div
        v-bind:class="{ counter: true, disabled: style.hotpDisabled }"
        v-if="entry.type === OTPType.hotp || entry.type === OTPType.hhex"
        v-on:click.stop="nextCode(entry)"
      >
        <IconRedo />
      </div>
    </div>

    <!-- TOTP countdown: depleting bottom bar + seconds badge -->
    <template v-if="entry.type !== OTPType.hotp && entry.type !== OTPType.hhex">
      <span class="remaining-badge">{{ remaining(entry) }}s</span>
      <div class="timebar">
        <div
          class="timebar-fill"
          v-bind:style="{ width: barPct(entry), background: ringColor(entry) }"
        ></div>
      </div>
    </template>

    <div class="movehandle">
      <IconBars />
    </div>

    <!-- Right-click context menu -->
    <template v-if="contextOpen">
      <div
        class="entry-ctx-backdrop"
        v-on:click.stop="closeContext"
        v-on:contextmenu.prevent.stop="closeContext"
      ></div>
      <div
        class="entry-ctx"
        v-bind:style="{ left: contextX + 'px', top: contextY + 'px' }"
        v-on:click.stop
      >
        <div class="entry-ctx-item" v-on:click.stop="ctxPin">
          <IconPin />
          {{ entry.pinned ? i18n.unpin : i18n.pin_to_top }}
        </div>
        <div
          class="entry-ctx-item"
          v-if="shouldShowQrIcon(entry)"
          v-on:click.stop="ctxShowQr"
        >
          <IconQr />
          {{ i18n.show_qr }}
        </div>
      </div>
    </template>
  </a>
</template>
<script lang="ts">
import { defineComponent } from "vue";
import { mapState as mapPiniaState } from "pinia";
import * as QRGen from "qrcode-generator";
import { OTPEntry, OTPType, CodeState, OTPAlgorithm } from "../../models/otp";
import { autofillTab } from "../../autofill";
import { EntryStorage } from "../../models/storage";
import {
  getPopupTargetTab,
  getSiteNameFromTab,
  getMatchedEntries,
  normalizeHost,
  stripBoundHost,
} from "../../utils";
import { useStyleStore } from "../../store/Style";
import { useCurrentViewStore } from "../../store/CurrentView";
import { useQrStore } from "../../store/Qr";
import { useMenuStore } from "../../store/Menu";
import { useNotificationStore } from "../../store/Notification";
import { useAccountsStore } from "../../store/Accounts";

import IconMinusCircle from "../../../svg/minus-circle.svg";
import IconRedo from "../../../svg/redo.svg";
import IconQr from "../../../svg/qrcode.svg";
import IconBars from "../../../svg/bars.svg";
import IconPin from "../../../svg/pin.svg";

const computedPrototype = [
  mapPiniaState(useAccountsStore, [
    "OTPType",
    "sectorStart",
    "sectorOffset",
    "second",
    "encryption",
  ]),
  mapPiniaState(useStyleStore, ["style"]),
  mapPiniaState(useMenuStore, ["theme"]),
];

let computed = {};

for (const module of computedPrototype) {
  Object.assign(computed, module);
}

export default defineComponent({
  computed,
  props: {
    entry: OTPEntry,
    tabindex: Number,
    matched: Boolean,
    dimmed: Boolean,
    notSearched: Boolean,
  },
  data() {
    return {
      counterDraft: null as string | null,
      contextOpen: false,
      contextX: 0,
      contextY: 0,
    };
  },
  watch: {
    "style.isEditing"() {
      this.counterDraft = null;
    },
  },
  methods: {
    openContext(e: MouseEvent) {
      // No menu while editing (pin is always available, so the menu always opens)
      if (useStyleStore().style.isEditing) {
        return;
      }
      const menuW = 180;
      this.contextX = Math.max(
        8,
        Math.min(e.clientX, window.innerWidth - menuW - 8),
      );
      this.contextY = e.clientY;
      this.contextOpen = true;
    },
    closeContext() {
      this.contextOpen = false;
    },
    ctxPin() {
      this.closeContext();
      if (this.entry) {
        this.pin(this.entry);
      }
    },
    ctxShowQr() {
      this.closeContext();
      if (this.entry) {
        this.showQr(this.entry);
      }
    },
    noCopy(code: string) {
      return (
        code === CodeState.Encrypted ||
        code === CodeState.Invalid ||
        code.startsWith("•")
      );
    },
    shouldShowQrIcon(entry: OTPEntry) {
      return (
        !useMenuStore().exportDisabled &&
        entry.secret !== null &&
        entry.type !== OTPType.battle &&
        entry.type !== OTPType.steam
      );
    },
    showCode(code: string) {
      if (code === CodeState.Encrypted) {
        return this.i18n.encrypted;
      } else if (code === CodeState.Invalid) {
        return this.i18n.invalid;
      } else {
        return code;
      }
    },
    showBulls(entry: OTPEntry) {
      if (entry.code === CodeState.Encrypted) {
        return this.i18n.encrypted;
      } else if (entry.code === CodeState.Invalid) {
        return this.i18n.invalid;
      }

      if (entry.code.startsWith("•")) {
        return entry.code;
      }

      return new Array(entry.digits).fill("•").join("");
    },
    displayIssuer(entry: OTPEntry) {
      return stripBoundHost(entry.issuer);
    },
    monogram(entry: OTPEntry) {
      const name = stripBoundHost(entry.issuer) || entry.account || "";
      return (name.trim()[0] || "?").toUpperCase();
    },
    monoStyle(entry: OTPEntry) {
      const hue = hueFromString(entry.issuer || entry.account || "");
      return {
        background: `oklch(0.86 0.07 ${hue})`,
        color: `oklch(0.42 0.16 ${hue})`,
      };
    },
    remaining(entry: OTPEntry) {
      const period = entry.period || 30;
      return period - (this.second % period);
    },
    ringColor(entry: OTPEntry) {
      const left = this.remaining(entry);
      if (left > 10) {
        return "var(--ok)";
      }
      if (left > 5) {
        return "var(--warn)";
      }
      return "var(--danger)";
    },
    // Width of the depleting countdown bar (full at refresh, shrinks to ~0).
    barPct(entry: OTPEntry) {
      const period = entry.period || 30;
      return ((this.remaining(entry) / period) * 100).toFixed(1) + "%";
    },
    async removeEntry(entry: OTPEntry) {
      if (await useNotificationStore().confirm(this.i18n.confirm_delete)) {
        await entry.delete();
        await useAccountsStore().deleteCode(entry.hash);
      }
      return;
    },
    async pin(entry: OTPEntry) {
      useAccountsStore().pinEntry(entry);
      // reordering restarts the timer-circle animation; re-sync its phase
      useAccountsStore().resyncSector();
      await EntryStorage.set(useAccountsStore().entries);
      const codesEl = document.getElementById("codes") as HTMLDivElement;
      codesEl.scrollTop = 0;
    },
    showQr(entry: OTPEntry) {
      const hue = hueFromString(entry.issuer || entry.account || "");
      useQrStore().setQr({
        src: getQrUrl(entry),
        issuer: stripBoundHost(entry.issuer),
        account: entry.account,
        monogram: this.monogram(entry),
        monoBg: `oklch(0.86 0.07 ${hue})`,
        monoFg: `oklch(0.42 0.16 ${hue})`,
      });
      useStyleStore().showQr();
      return;
    },
    resetCounter(entry: OTPEntry, input: HTMLInputElement) {
      this.counterDraft = null;
      input.value = String(entry.counter);
    },
    async saveCounter(entry: OTPEntry, input: HTMLInputElement) {
      const style = useStyleStore();
      if (this.counterDraft === null || style.style.hotpDisabled) return;
      const counter = Number(this.counterDraft);
      // Reserve MAX_SAFE_INTEGER for the persisted position after the last code.
      if (
        !/^\d+$/.test(this.counterDraft) ||
        !Number.isSafeInteger(counter) ||
        counter >= Number.MAX_SAFE_INTEGER
      ) {
        this.resetCounter(entry, input);
        useNotificationStore().alert(this.i18n.invalid_hotp_counter);
        return;
      }
      if (counter === entry.counter) {
        this.resetCounter(entry, input);
        return;
      }
      style.toggleHotpDisabled();
      try {
        await useAccountsStore().updateHotpCounter(entry, counter);
      } catch {
        useNotificationStore().alert(this.i18n.updateFailure);
      } finally {
        this.resetCounter(entry, input);
        style.toggleHotpDisabled();
      }
    },
    async nextCode(entry: OTPEntry) {
      const style = useStyleStore();
      if (style.style.hotpDisabled || style.style.isEditing) {
        return;
      }
      if (entry.secret === null) {
        entry.generate();
        await this.copyCode(entry);
        return;
      }
      if (entry.counter >= Number.MAX_SAFE_INTEGER) {
        useNotificationStore().alert(this.i18n.invalid_hotp_counter);
        return;
      }
      // Request under the click gesture, then copy the code after persistence.
      const clipboardPermission = requestClipboardPermission();
      style.toggleHotpDisabled();
      try {
        await useAccountsStore().updateHotpCounter(entry);
      } catch {
        style.toggleHotpDisabled();
        useNotificationStore().alert(this.i18n.updateFailure);
        return;
      }
      setTimeout(() => style.toggleHotpDisabled(), 3000);
      await this.copyCode(entry, clipboardPermission);
    },
    setEntryField(
      entry: OTPEntry,
      field: "issuer" | "account" | "host",
      value: string,
    ) {
      useAccountsStore().setEntryField({ entry, field, value });
    },
    updateHost(entry: OTPEntry) {
      useAccountsStore().setEntryField({
        entry,
        field: "host",
        value: normalizeHost(entry.host),
      });
      entry.update();
    },
    async updateIssuer(entry: OTPEntry) {
      if (entry.issuer.includes("::")) {
        // storage only ever holds a previously-accepted (valid) issuer, so
        // reload it from there to restore the pre-edit value and refuse the
        // write, mirroring AddAccountPage's "::" rejection.
        useNotificationStore().alert(this.i18n.errorissuer);
        const stored = (await EntryStorage.get()).find(
          (e) => e.hash === entry.hash,
        );
        useAccountsStore().setEntryField({
          entry,
          field: "issuer",
          value: stored ? stored.issuer : "",
        });
        return;
      }
      entry.update();
    },
    async copyCode(entry: OTPEntry, clipboardPermission?: Promise<boolean>) {
      if (
        useStyleStore().style.isEditing ||
        entry.code === CodeState.Invalid ||
        entry.code.startsWith("•")
      ) {
        return;
      }

      if (entry.code === CodeState.Encrypted) {
        useStyleStore().showInfo(true);
        useCurrentViewStore().changeView("EnterPasswordPage");
        return;
      }

      const code = entry.code;
      (clipboardPermission ?? requestClipboardPermission()).then((granted) => {
        const codeClipboard = document.getElementById("codeClipboard");
        if (!granted || !(codeClipboard instanceof HTMLInputElement)) {
          return;
        }

        const lastActiveElement = document.activeElement;
        codeClipboard.value = code;
        codeClipboard.focus();
        codeClipboard.select();
        const copied = document.execCommand("Copy");
        if (lastActiveElement instanceof HTMLElement) {
          lastActiveElement.focus();
        }
        if (copied) {
          useNotificationStore().ephermalMessage(this.i18n.copied);
        }
      });

      if (useMenuStore().useAutofill) {
        const tab = await getPopupTargetTab();
        if (tab?.url) {
          const matched = getMatchedEntries(
            getSiteNameFromTab(tab),
            [entry],
            true,
          );
          if (matched && matched.length === 1) {
            await autofillTab(tab, code);
          }
        }
      }
    },
  },
  components: {
    IconMinusCircle,
    IconRedo,
    IconQr,
    IconBars,
    IconPin,
  },
});

function requestClipboardPermission() {
  return chrome.permissions
    .request({ permissions: ["clipboardWrite"] })
    .catch(() => false);
}

// Stable 0-359 hue from a string (FNV-1a) for monogram avatar tinting.
function hueFromString(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % 360;
}

// TODO: move most of this to a models file and reuse for backup stuff
function getQrUrl(entry: OTPEntry) {
  const issuer = stripBoundHost(entry.issuer);
  // Encode issuer and account separately so the "issuer:account" separator
  // stays a literal colon. Encoding the whole label turned it into %3A, which
  // several authenticators (incl. Google) fail to parse. (#1302)
  const label = issuer
    ? encodeURIComponent(issuer) + ":" + encodeURIComponent(entry.account)
    : encodeURIComponent(entry.account);
  const type =
    entry.type === OTPType.hex
      ? OTPType[OTPType.totp]
      : entry.type === OTPType.hhex
        ? OTPType[OTPType.hotp]
        : OTPType[entry.type];
  const otpauth =
    "otpauth://" +
    type +
    "/" +
    label +
    "?secret=" +
    entry.secret +
    (issuer || entry.host
      ? "&issuer=" +
        encodeURIComponent(issuer) +
        (entry.host ? "::" + encodeURIComponent(entry.host) : "")
      : "") +
    (entry.type === OTPType.hotp || entry.type === OTPType.hhex
      ? "&counter=" + entry.counter
      : "") +
    (entry.type === OTPType.totp && entry.period !== 30
      ? "&period=" + entry.period
      : "") +
    (entry.digits !== 6 ? "&digits=" + entry.digits : "") +
    (entry.algorithm !== OTPAlgorithm.SHA1
      ? "&algorithm=" + OTPAlgorithm[entry.algorithm]
      : "");
  const qr = QRGen(0, "L");
  qr.addData(otpauth);
  qr.make();
  return qr.createDataURL(5);
}
</script>
