<script setup>
import { computed, reactive, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import * as v from 'valibot'

import { fetchProfile } from '@/api/twitter'
import { feedQuery } from '@/utils/feedQuery'
import { accountSchema } from '@/utils/handle'
import { useBusy } from '@/composables/useBusy'
import { useStalkGuard } from '@/composables/useStalkGuard'
import { useGeneralStore } from '@/stores/general'

const props = defineProps({
  variant: { type: String, default: 'default' },
})

const isMini = computed(() => props.variant === 'mini')

const route = useRoute()
const router = useRouter()
const store = useGeneralStore()
const { honeypot, looksAutomated, throttle, record } = useStalkGuard()
const busy = useBusy()

const schema = v.object({ account: accountSchema })

/**
 * On the target page the field shows the text that got you there — a URL
 * stays a URL. Falls back to the bare handle on a direct load, where there
 * is nothing typed to show. The homepage has no route param, so it is empty.
 */
function fieldFor(username) {
  if (!username) return ''
  return store.queryFor(username) || username
}

const state = reactive({ account: fieldFor(String(route.params.username ?? '')) })

watch(() => route.params.username, (username) => {
  state.account = fieldFor(String(username ?? ''))
})

const loading = ref(false)

/**
 * The line under the field saying why the last lookup didn't go through.
 * Only the homepage form shows one. The mini form hands a failed lookup to
 * the profile page, which has its own states for it, and has no designed
 * spot for the other two cases (bad input, too many lookups).
 */
const message = ref('')

// Changing the field starts a new attempt, so the old reason goes.
watch(() => state.account, () => { message.value = '' })

const TOO_MANY = 'Too many lookups. Try again in a minute.'

function failureMessage(code, handle) {
  if (code === 'not-found') return `No account called @${handle} on Twitter`
  if (code === 'adult') return `@${handle}? That’s haram, bro. We don’t show adult accounts.`
  if (code === 'rate-limited') return TOO_MANY
  return 'Couldn’t reach Twitter. Try again.'
}

/** The profile already open stays as it is shown; another starts afresh. */
function goToTarget(username) {
  const isOpen = String(route.params.username ?? '').toLowerCase() === username.toLowerCase()

  return router.push({ name: 'target', params: { username }, query: isOpen ? feedQuery(route.query) : {} })
}

// Where the homepage's button leads with nothing typed: the account of
// whoever made the app.
const DEFAULT_HANDLE = 'akadivlopr'

/** The schema turned the input down. On the homepage an empty field goes to
 *  the default account; in the mini form it isn't a lookup, and gets no
 *  line. */
function onInvalid() {
  if (isMini.value) return

  if (state.account.trim()) message.value = 'That isn’t a username or profile link'
  else stalk(DEFAULT_HANDLE, DEFAULT_HANDLE)
}

function onSubmit(event) {
  return stalk(state.account, event.data.account)
}

/** Looks `handle` up and opens its profile. `typed` is what the field held. */
async function stalk(typed, handle) {
  if (loading.value) return          // a lookup is already out
  if (looksAutomated()) return       // honeypot or instant submit: give nothing away

  // Already looked this one up — navigate without spending a credit. The
  // stored handle is used so the address reads the same as on a first lookup,
  // however it was capitalised this time. Asking again counts as trying
  // again, so a failure remembered for it is dropped.
  const known = store.profileFor(handle)

  if (known) {
    store.clearFailure(known.handle)
    store.rememberQuery(typed, known.handle)

    // Nothing to wait for, so the only wait is the ad's, where one is due
    // (useBusy), with the page arriving behind it. Not for the profile that
    // is open already: nothing opens.
    const isOpen = String(route.params.username ?? '').toLowerCase() === known.handle.toLowerCase()
    const shown = isOpen
      ? () => {}
      : busy.startWithAd('Loading profile', { what: `Opening @${known.handle}`, needed: false })

    try {
      await goToTarget(known.handle)
    } finally {
      await shown()
    }

    return
  }

  // Over the client-side limit: stop before spending anything.
  if (throttle()) {
    if (!isMini.value) message.value = TOO_MANY
    return
  }

  // The screen blurs under the drawing logo until the profile's page is up,
  // or the reason it isn't shows under the field. With an ad where one is
  // due (useBusy), and then for three seconds at the least.
  loading.value = true
  record()
  const done = busy.startWithAd('Loading profile', { what: `Looking up @${handle}` })

  try {
    const profile = await fetchProfile(handle)
    store.setProfile(profile)
    store.rememberQuery(typed, profile.handle)
    await goToTarget(profile.handle)
  } catch (error) {
    if (isMini.value) {
      // The profile page shows "isn't on Twitter" or "Couldn't load" from this,
      // without asking the API a second time.
      store.setFailure(handle, error?.code)
      store.rememberQuery(typed, handle)
      await goToTarget(handle)
    } else {
      message.value = failureMessage(error?.code, handle)
    }
  } finally {
    await done()
    loading.value = false
  }
}
</script>

<template>
  <UForm
    :schema="schema"
    :state="state"
    class="flex items-center"
    :class="isMini ? 'gap-x-3 md:gap-x-6' : 'flex-col gap-y-10 md:gap-y-9 2xl:gap-y-10'"
    @submit="onSubmit"
    @error="onInvalid"
  >
    <!-- Honeypot: off-screen for people, irresistible to naive bots. -->
    <input
      v-model="honeypot"
      type="text"
      name="website"
      tabindex="-1"
      autocomplete="off"
      aria-hidden="true"
      class="absolute -left-[9999px] size-0 opacity-0"
    >

    <!-- The homepage's takes the width the page gives the form. -->
    <UFormField
      name="account"
      :class="!isMini && 'w-full'"
      :ui="{ error: 'hidden' }"
    >
      <div
        class="flex flex-col"
        :class="isMini ? '' : 'gap-y-2'"
      >
        <UInput
          variant="none"
          :size="isMini ? 'md' : 'xl'"
          :disabled="loading"
          placeholder="@username, or URL"
          :ui="{
            root: 'w-full',
            base: `
              ${ isMini ? 'text-sm ps-6 pe-6' : 'text-2xl md:text-[27px]/8 2xl:text-3xl text-center' }
              text-primary placeholder:text-oil white:placeholder:text-muted rounded-none ring-0
            `,
            leading: 'ps-0',
            trailing: 'pe-0'
          }"
          v-model="state.account"
        >
          <!-- On the homepage the eyes open once something is typed. The
               mini form keeps them, typed in or not. -->
          <template #leading>
            <BaseLeftEye
              v-if="isMini || state.account"
              :class="isMini && 'w-4'"
            />
          </template>
          <template #trailing>
            <BaseRightEye
              v-if="isMini || state.account"
              :class="isMini && 'w-4'"
            />
          </template>
        </UInput>

        <BaseBorder class="w-full" />

        <!-- Pushes the button down while it shows, as in the design. -->
        <p
          v-if="message"
          role="alert"
          class="text-base text-oil white:text-muted text-center"
        >
          {{ message }}
        </p>
      </div>
    </UFormField>

    <UButton
      type="submit"
      :size="isMini ? 'md' : 'xl'"
      :disabled="loading"
      :ui="{
        base: isMini ? 'px-6' : 'px-14 py-3'
      }"
      :label="isMini ? 'Stalk' : `Let's Stalk`"
    />
  </UForm>
</template>
