<script setup>
import { computed, ref, useTemplateRef, watch } from 'vue'
import { useRoute } from 'vue-router'
import { useHead } from '@unhead/vue'

import { useAllMedia } from '@/composables/useAllMedia'
import { useBusy } from '@/composables/useBusy'
import { useDateRange } from '@/composables/useDateRange'
import { useFeedAddress } from '@/composables/useFeedAddress'
import { useFeedSearch } from '@/composables/useFeedSearch'
import { useHeldDown } from '@/composables/useHeldDown'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useMediaViewer, viewerItems } from '@/composables/useMediaViewer'
import { useProfileLoader } from '@/composables/useProfileLoader'
import { useStickyTabs } from '@/composables/useStickyTabs'
import { useTargetFeeds } from '@/composables/useTargetFeeds'
import { useGeneralStore } from '@/stores/general'

const route = useRoute()
const store = useGeneralStore()

const username = computed(() => String(route.params.username ?? ''))
// Set on a tweet's page: the profile stays beside it, and the tweet and its
// replies stand where the feed would (TweetDetail). On a phone the profile
// and its tabs step aside, so they get the whole screen.
const tweetId = computed(() => (route.params.tweetId ? String(route.params.tweetId) : null))

// The account as the store holds it, fetched whenever something of it is
// missing, and what the page shows meanwhile (`status`).
const { profile, tweets, pinned, status, tryAgain } = useProfileLoader(username, tweetId)

// The tab reads the way Twitter's does, "Name (@handle) / Twitter" on a
// profile and 'Name on Twitter: "text" / Twitter' on a tweet, with this
// site's name at the end and "Twitter" where it names itself. Until
// the profile is here it's just the site's name (as in App.vue).
const SITE_NAME = 'Stalki'

const title = computed(() => {
  const account = profile.value
  const tweet = tweetId.value ? store.tweetFor(tweetId.value) : null

  if (tweet) {
    const text = tweet.parts.map(part => part.text).join('')
    const name = tweet.author.name || `@${tweet.author.handle}`

    return `${name} on Twitter${text ? `: "${text}"` : ''} / ${SITE_NAME}`
  }

  // An adult account's profile may be here (it is found out by its first
  // tweets), and its name is not shown either.
  return account && status.value !== 'adult'
    ? `${account.name || account.handle} (@${account.handle}) / ${SITE_NAME}`
    : SITE_NAME
})

useHead({ title })

// From tablets up the profile stands beside the tweets. On a phone it is
// above them, with the search field in a bar at the bottom of the screen,
// and once it has scrolled away its tabs stay at the top. Most of that is
// CSS; this is for what CSS can't change.
const tabletUp = useMediaQuery('(min-width: 48rem)')

// Adsterra's ads (AdSlot, src/utils/ads.js). A banner at the top: the wide
// one across the page on a desktop, which alone has the room for it, and the
// small one above the tweets below that. Never both.
const desktop = useMediaQuery('(min-width: 80rem)')

// The wide one stands above both columns, so it holds the profile's column
// down until it has scrolled away: the column is that much shorter meanwhile
// (useHeldDown), or the Support button at its foot would be cut.
const { held, measure: measureHeld } = useHeldDown({
  row: useTemplateRef('columns'),
  column: useTemplateRef('profileColumn'),
})

watch([desktop, username], measureHeld, { flush: 'post' })

// More among the tweets. From tablets up, one: the box, after the 25th.
// Among the cards it comes after the 24th instead, the pin counted, where a
// row of two or of three is full. On a phone the box is a third of the
// screen, so the small banner stands in for it: after the 8th tweet and
// after every 20th from there, a few screens apart, and none among the
// cards. (The native one is left out: it came as four ads one above the
// other, two screens tall. AdSlot still takes unit="native" for when its
// layout is one row.)
function adAfter(index) {
  return tabletUp.value ? index === 24 : index % 20 === 7
}

// And on a phone one that stays at the foot of the screen (AdBar), until it
// is closed. While it is up, 74px tall, the search bar stands on it and the
// tweets end clear of both.
const adBar = ref(false)

// How the feed is shown, which the page's address keeps, so a link or a
// reload opens it the same way (useFeedAddress):
//
//   tab   Tweets, Replies or Media. Every profile opens on its tweets, as
//         on X.
//   view  List or Grid.
//   sort  the order every tab is read in, picked beside List and Grid: newest
//         first, X's own Top, or oldest first (searchPage() in the API
//         module).
//
// On a tweet's page the tabs still show how the feed was left. Picking one
// goes back to the feed, opened that way, and so do dates picked and words
// searched for there.
const address = useFeedAddress({
  handle: computed(() => profile.value?.handle ?? username.value),
  tweetId,
})
const { tab, view, sort } = address

// What every tab is kept to: the dates under the tabs (`from` and `to` are
// the fields, `dates` what the feeds go by) and the search field's words
// (`search` is the field, `words` what the feeds go by).
const range = useDateRange(profile, address, { applied: waitWithAd })
const { from, to, dates, firstDate, lastDate, clearDates, datesPicked } = range
const feedSearch = useFeedSearch(address)
const { search, words, searchNow } = feedSearch

// From a note that the words or dates found nothing, back to all of the
// account's tweets: the words and the dates both go, at once.
function showEverything() {
  search.value = ''
  searchNow()
  clearDates()
}

const sortItems = [
  { label: 'Recent', value: 'recent' },
  { label: 'Popular', value: 'popular' },
  { label: 'Oldest', value: 'oldest' },
]

// Oldest first picked in the menu, and dates set in the fields, wait behind
// the drawing logo with an ad, where one is due (useBusy), as a profile
// opened from the form and See all media do: three seconds, the tweets
// arriving meanwhile. Not the same asked for by the address, a link's or a
// step back's.
const busy = useBusy()

function waitWithAd() {
  const line = { tweets: 'Loading tweets', replies: 'Loading replies', media: 'Loading media' }[tab.value]

  busy.startWithAd(line, { needed: false })()
}

function sorted(order) {
  if (order === 'oldest') waitWithAd()
}

// After the last tweet: in reach means fetch the next page (useTargetFeeds).
const sentinel = ref(null)

// Each tab's feed, under the key the store keeps it by, and its paging.
const {
  limits,
  feedKey,
  searched,
  FEEDS,
  feed,
  hiddenFromSearch,
  feedGroups,
  loadingMore,
  loadMoreFailed,
  loadMore,
  tryMoreAgain,
  resetFailures,
  recheckEnd,
  firstPageFailed,
  firstPageLoading,
  couldntLoad,
  shimmerCards,
  loadingLabel,
} = useTargetFeeds({ username, profile, tab, view, words, dates, sort, sentinel })

// "See all media", under the tabs.
const { seeAllMedia, mediaOpening, noMedia } = useAllMedia({
  feedKey,
  profile,
  tab,
  loadMore,
  loadingMore,
  loadMoreFailed,
  recheckEnd,
})

// On a phone the tabs' line stays at the top of the screen, and List and
// Grid join it once their own line has gone under it.
const tabsBar = useTemplateRef('tabsBar')
const viewLine = useTemplateRef('viewLine')
const tweetsBox = useTemplateRef('tweetsBox')

const { viewJoinsTabs, feedTop, notePressedTab, backToTop } = useStickyTabs({
  tabsBar,
  viewLine,
  tweetsBox,
  tabletUp,
  tweetId,
})

// The pinned tweet heads the Tweets tab, in either layout. As on X, the
// other tabs have none, and neither do tweets kept to some words or dates,
// or read in another order: it is among them if it belongs there. It comes
// in with the tweets under it, rather than standing alone over their
// shimmer.
const pin = computed(() => (
  tab.value === 'tweets' && !searched.value && store.tweetsFor(username.value) ? pinned.value : null
))

/**
 * In the grid, a card's still opens its own tweet's media, as in the list.
 * Only on the Media tab, where the media are the point, does it open those
 * of every card, in the grid's order, starting at that card's, so the viewer
 * pages through them all ("See all media" is the way to that elsewhere).
 */
const viewer = useMediaViewer()

function openGridMedia(tweet) {
  if (tab.value !== 'media') {
    viewer.show(viewerItems(tweet))
    return
  }

  const cards = [pin.value, ...feed.value.map(item => item.retweeted ?? item)].filter(Boolean)
  // A quote with no media of its own brings what it quotes, which may be in
  // the grid already, as itself or under another quote. Each is shown once,
  // where it first comes.
  const seen = new Set()
  const items = cards.flatMap(viewerItems).filter((item) => {
    if (seen.has(item.key)) return false

    seen.add(item.key)
    return true
  })
  const owner = tweet.media.length ? tweet : (tweet.quoted ?? tweet)

  viewer.show(items, items.findIndex(item => item.tweetId === owner.id), { gallery: feedKey.value })
}

/** Stands where the tweets would be when there are none to show. */
const feedNote = computed(() => {
  if (profile.value?.isProtected) return 'These tweets are protected'

  // Until the feed's first page is in, the shimmer stands there instead.
  const nothing = FEEDS[tab.value].list(feedKey.value)?.length === 0

  // Twitter's search leaves this account out, and the search is all there
  // is for words, dates, another order, the replies and the media.
  if (nothing && hiddenFromSearch.value) return 'Twitter hides this account from search'

  if (limits.value) {
    if (!nothing) return ''

    if (words.value) {
      return {
        tweets: 'No tweets found',
        replies: 'No replies found',
        media: 'No media found',
      }[tab.value]
    }

    return {
      tweets: 'No tweets in these dates',
      replies: 'No replies in these dates',
      media: 'No media in these dates',
    }[tab.value]
  }

  // Read in another order, the search found nothing, though the account
  // may have tweeted.
  if (sort.value !== 'recent') {
    if (!nothing) return ''

    return { tweets: 'No tweets found', replies: 'No replies found', media: 'No media found' }[tab.value]
  }

  if (tab.value === 'media') return nothing ? 'No media yet' : ''
  if (tab.value === 'replies') return nothing ? 'No replies yet' : ''

  if (!store.tweetsFor(username.value)) return ''
  if (!tweets.value.length && !pinned.value) return 'No tweets yet'

  return ''
})

// The way back the note offers when the words or dates found nothing, named
// for what was asked: the words, or the dates alone. Either clears both.
const noteClears = computed(() => {
  if (!feedNote.value || !limits.value || profile.value?.isProtected) return ''
  return words.value ? 'Clear search' : 'Clear dates'
})

// Looking someone else up from here reuses this component, so anything that
// belonged to the last profile is cleared. The rest is in the address, which
// the next profile has its own of. (The router puts the page back at the
// top.)
watch(username, () => {
  resetFailures()
  range.reset()
  feedSearch.reset()

  recheckEnd()
})

// Other words, dates or orders are other feeds: a page that failed for the
// last ones says nothing about these.
watch([words, dates, sort], () => resetFailures())

// Another tab, layout, search, stretch of dates or order starts from its
// top, and may leave the end of the feed in reach at once: that is how a
// feed's first page is asked for, other than the timeline's own.
watch([tab, view, words, dates, sort], () => {
  window.scrollTo({ top: feedTop() })
  recheckEnd()
})

const contentTabs = [
  { label: 'Tweets', value: 'tweets' },
  { label: 'Replies', value: 'replies' },
  { label: 'Media', value: 'media' },
]

const viewTabs = [
  { label: 'List', value: 'list' },
  { label: 'Grid', value: 'grid' },
]

// The selected tab and its underline take the text colour, not the accent.
// Unselected ones are muted, which is the component's default. A little
// further apart on a phone, as its design draws them.
const tabsUi = {
  list: 'border-0 gap-x-4 md:gap-x-3 p-0',
  trigger: 'data-[state=active]:text-default p-0',
  indicator: 'bg-(--ui-text)',
}

// The sort reads like See all media: no box, in the text's colour, easing
// down to the muted one on hover and while open. Its menu is square in the
// page's colours, as the date fields' calendars are.
const sortUi = {
  base: 'w-auto p-0 pe-5 text-sm text-default hover:text-muted data-[state=open]:text-muted cursor-pointer',
  trailing: 'pe-0',
  trailingIcon: 'size-4 text-current',
  // Opens and closes at once, with no grow or shrink. Above the phone's
  // pinned tabs, as the date calendars are: opening upwards for want of room
  // below, it would otherwise pass behind them.
  content: 'z-20 w-auto min-w-36 rounded-none shadow-none bg-secondary ring-oil/30 dark:ring-zinc-700 white:ring-zinc-300 data-[state=open]:animate-none data-[state=closed]:animate-none',
  viewport: 'divide-y-0',
  group: 'p-1',
  item: 'before:rounded-none text-sm data-highlighted:not-data-disabled:before:bg-(--ui-text)/8',
  itemTrailingIcon: 'size-4',
}
</script>

<template>
  <UContainer
    class="flex-1 flex flex-col pt-1 md:pt-5"
    :style="{ '--ad-bar': adBar ? '74px' : '0px' }"
  >
    <!-- A desktop's banner, across the page above both columns, where there
         is a profile to show. One for each account opened. -->
    <AdSlot
      v-if="desktop && !(status === 'not-found' || status === 'adult' || status === 'failed')"
      :key="username"
      unit="wide"
      class="mb-5"
      @blocked="measureHeld"
    />

    <!-- No profile to show, so the feed column stands alone, centred, with
         the form to look up someone else. -->
    <div
      v-if="status === 'not-found' || status === 'adult' || status === 'failed'"
      class="w-full max-w-150 mx-auto flex flex-col gap-y-6"
    >
      <StalkForm variant="mini" />

      <div
        role="status"
        class="pt-12 flex flex-col items-center gap-y-1 text-center"
      >
        <template v-if="status === 'not-found'">
          <p>@{{ username }} isn’t on Twitter</p>
          <p class="text-sm text-muted">Check the username and try again.</p>
        </template>

        <template v-else-if="status === 'adult'">
          <p>@{{ username }}? That’s haram, bro</p>
          <p class="text-sm text-muted">Lower your gaze. We don’t show adult accounts.</p>
        </template>

        <template v-else>
          <p>Couldn’t load @{{ username }}</p>
          <ULink class="text-sm text-primary underline" @click="tryAgain">
            Try again
          </ULink>
        </template>
      </div>
    </div>

    <!-- From tablets up, two columns: the profile, which stays put, and the
         tweets, which the page scrolls. On a phone they are one column, and
         neither column has a box of its own (`contents`), so their parts can
         be put in the phone's order: the form, the profile, its tabs, the
         tweets. On a tweet's page a phone leaves the profile and its tabs
         out, as the mobile design draws it: the form, then the tweet and
         its replies. -->
    <div v-else ref="columns" class="flex flex-col md:flex-row md:items-start md:gap-x-6 w-full">
      <!-- The profile on its way: its shape, in the shimmer. -->
      <div
        v-if="status === 'loading'"
        role="status"
        class="max-md:order-2 md:w-70 xl:w-[375px] md:shrink-0 md:sticky md:top-[calc(var(--ui-header-height)+1.25rem)]"
        :class="tweetId && 'max-md:hidden'"
      >
        <ShimmerProfile />
        <span class="sr-only">Loading @{{ username }}</span>
      </div>

      <!-- Stays where it starts, just under the header, while the page
           scrolls the tweets past it. 375px wide from 1280px, as the desktop
           design draws it. Below that 280px, a little under the tablet
           design's 300 so the tweets get the room.

           In a window too short for all of it, it scrolls by itself (with no
           bar drawn), or the dates at its foot could never be reached: the
           feed beside it has no end to bring them up. A box that scrolls
           cuts what reaches past it, so it is 4px larger on each side and at
           the foot, for the focus outlines and the last brush line, with
           margins that keep everything in it exactly where it was.

           It is as tall as the window under the header, so the Support
           button can sit at its foot: less what a banner above the columns
           holds it down by (`--held`), while that is still in view. -->
      <div
        v-else
        ref="profileColumn"
        class="
          max-md:contents md:w-72 xl:w-[383px] md:-mx-1 md:px-1 md:pb-1 md:shrink-0 md:space-y-3
          md:flex md:flex-col
          md:sticky md:top-[calc(var(--ui-header-height)+1.25rem)]
          md:h-[calc(100dvh-var(--ui-header-height)-1.25rem-var(--held))] md:overflow-y-auto
          md:[scrollbar-width:none] md:[&::-webkit-scrollbar]:hidden
        "
        :style="{ '--held': `${held}px` }"
      >
        <ProfileHeader
          :profile="profile"
          :username="username"
          :class="tweetId && 'max-md:hidden'"
        />

        <!-- The tabs, and what the tweets are kept to, one under the other:
             at the end of the profile column from tablets up, and under the
             profile on a phone. There the block has no box of its own
             (`contents`), so the tabs' line can stay at the top of the
             screen while the rest scrolls away with the profile, and the
             search field leaves for a bar at the bottom of the screen. -->
        <div
          class="md:mt-4 md:flex md:flex-col md:gap-y-3"
          :class="tweetId ? 'max-md:hidden' : 'max-md:contents'"
        >
          <!-- On a phone, in the page's own colour from edge to edge, so
               the tweets pass beneath it. List and Grid join the tabs once
               their own line has gone under them (viewJoinsTabs). -->
          <div
            ref="tabsBar"
            class="
              max-md:order-3 sticky top-0 z-10 flex items-center justify-between
              bg-secondary -mx-4 px-4 py-3 sm:-mx-6 sm:px-6
              md:static md:z-auto md:block md:bg-transparent md:mx-0 md:p-0
            "
          >
            <UTabs
              v-model="tab"
              variant="link"
              color="neutral"
              :content="false"
              :items="contentTabs"
              :ui="tabsUi"
              @pointerdown.capture="notePressedTab"
              @click="backToTop"
            />

            <UTabs
              v-if="viewJoinsTabs"
              v-model="view"
              variant="link"
              color="neutral"
              :content="false"
              :items="viewTabs"
              :ui="tabsUi"
            />
          </div>

          <!-- List and Grid, and at the line's end the order the tweets are
               read in. Picked on a tweet's page, it goes back to the feed,
               as the tabs do. The button always reads "Sort by"; the order
               picked is the one ticked in its menu. -->
          <div class="max-md:order-3 max-md:mb-3 flex items-center justify-between gap-x-4">
            <UTabs
              ref="viewLine"
              v-model="view"
              variant="link"
              color="neutral"
              :content="false"
              :items="viewTabs"
              :ui="tabsUi"
            />

            <USelect
              v-model="sort"
              :items="sortItems"
              variant="none"
              size="sm"
              trailing-icon="lucide:chevron-down"
              selected-icon="lucide:check"
              aria-label="Sort"
              :content="{ align: 'end', sideOffset: 8 }"
              :ui="sortUi"
              @update:model-value="sorted"
            >
              Sort by
            </USelect>
          </div>

          <!-- A plain link, flush with the tabs above it, in the text's own
               color: muted, it read as one more tab that isn't selected. The
               icon in front marks it as something to press. It is one of the
               profile's own kind (the cave, the potion), at their size. On
               hover it eases down to the muted color. -->
          <UButton
            variant="link"
            color="neutral"
            size="md"
            icon="game-icons:mona-lisa"
            class="max-md:order-3 max-md:mb-3 self-start p-0 gap-x-1"
            :ui="{
              base: 'text-default hover:text-muted active:text-muted',
              leadingIcon: 'size-4'
            }"
            :disabled="mediaOpening || noMedia"
            @click="seeAllMedia()"
          >
            See all media
          </UButton>

          <!-- The words every tab is kept to (ProfileSearch). On a phone it
               is in a bar along the bottom of the screen. -->
          <ProfileSearch v-model="search" :lifted="adBar" @search="searchNow" />

          <!-- The dates every tab is kept to, and the way back to all of
               them (ProfileDates). -->
          <ProfileDates
            v-model:from="from"
            v-model:to="to"
            :first-date="firstDate"
            :last-date="lastDate"
            :dates="dates"
            @picked="datesPicked"
            @clear="clearDates"
          />
        </div>

        <!-- A tip for whoever made this, on Ko-fi, in a tab of its own, under
             a line saying what it is for. The last thing in the profile
             column, as wide as the column: at its foot from tablets up, and
             under the dates on a phone. -->
        <div
          class="max-md:order-3 max-md:mb-3 flex flex-col gap-y-3 md:mt-auto md:mb-4"
          :class="tweetId && 'max-md:hidden'"
        >
          <p class="text-sm text-muted">
            Stalki is free for you, but every profile we fetch costs us.
          </p>

          <UButton
            to="https://ko-fi.com/divlopr"
            target="_blank"
            rel="noopener noreferrer"
            size="md"
            class="justify-center"
            :ui="{ base: 'px-4 py-2.5' }"
          >
            Support us?
          </UButton>
        </div>
      </div>
      <!-- min-w-0 lets a wide row of media scroll inside its tweet instead of
           stretching the column. -->
      <div class="max-md:contents md:grow md:min-w-0 md:flex md:flex-col md:gap-y-6 md:pb-16">
        <!-- Stays just under the header while the tweets scroll, in the
             page's own colour so they pass beneath it. The padding fills the
             gap up to the header and leaves a little air below; the negative
             margins keep the form where it sat without them. On a phone it
             is the first thing under the header, and leaves with it. -->
        <StalkForm
          variant="mini"
          class="
            max-md:order-1 pb-3 bg-secondary
            md:sticky md:top-(--ui-header-height) md:z-10 md:-mt-5 md:pt-5 md:-mb-3
          "
        />

        <!-- On a phone the tweets start just under the tabs and what
             follows them, a little closer together, and end clear of the
             search bar. They fill the screen under the tabs' line (43px
             tall) even when there are few or none yet, so that line can
             stay at the top while another tab, search or stretch of dates
             is on its way. A tweet's page has neither the tabs nor the bar,
             so it only keeps the design's gap under the form. -->
        <div
          ref="tweetsBox"
          class="max-md:order-4 flex flex-col gap-y-4 md:gap-y-6 md:p-0 md:min-h-0"
          :class="tweetId
            ? 'pt-1.5 pb-[calc(4rem+var(--ad-bar))]'
            : 'pt-1 pb-[calc(6rem+var(--ad-bar))] min-h-[calc(100dvh-43px)]'"
        >
          <!-- Below a desktop the banner is the small one, above the tweets. -->
          <AdSlot v-if="!desktop" :key="username" unit="small" />

          <!-- A tweet's page. Keyed, so moving to another tweet starts afresh. -->
          <template v-if="tweetId">
            <TweetDetail
              v-if="profile"
              :key="tweetId"
              :tweet-id="tweetId"
              :handle="profile.handle"
            />

            <!-- It waits for the profile beside it. -->
            <ShimmerTweet v-else />
          </template>

          <template v-else>
            <!-- Keyed like the rest, so its copied state doesn't carry over to
                 the next profile's pin. -->
            <BaseTweet
              v-if="pin && view === 'list'"
              :key="pin.id"
              :tweet="pin"
              variant="pinned"
            />

            <!-- After words or dates that found nothing, the way back to
                 everything follows in the same sentence, as Try again does
                 under the tweets. -->
            <p v-if="feedNote" role="status" class="pt-12 text-center text-sm text-muted">
              {{ feedNote }}<template v-if="noteClears">.
                <ULink class="text-primary underline" @click="showEverything">
                  {{ noteClears }}
                </ULink>
              </template>
            </p>

            <div
              v-else-if="firstPageFailed"
              role="status"
              class="pt-12 flex flex-col items-center gap-y-1 text-center"
            >
              <p>{{ couldntLoad }}</p>
              <ULink class="text-sm text-primary underline" @click="tryMoreAgain">
                Try again
              </ULink>
            </div>

            <!-- The cards keep about the size the designs draw them, 190px, as
                 many across as fit: three on desktop, two beside the profile
                 on a tablet. A phone has two, narrower, as its design draws
                 them. The pin first, and the cards on their way last. -->
            <div
              v-if="view === 'grid' && (pin || feed.length || shimmerCards)"
              class="grid grid-cols-2 md:grid-cols-[repeat(auto-fill,minmax(11.25rem,1fr))] gap-x-3 gap-y-4 items-start"
            >
              <BaseTweetCard
                v-if="pin"
                :key="pin.id"
                :tweet="pin"
                variant="pinned"
                @open-media="openGridMedia(pin)"
              />

              <template v-for="(item, index) in feed" :key="item.id">
                <BaseTweetCard
                  :tweet="item.retweeted ?? item"
                  :variant="item.retweeted ? 'repost' : 'own'"
                  @open-media="openGridMedia(item.retweeted ?? item)"
                />

                <!-- An ad, a row of its own once a row of cards is full.
                     Not on a phone: see adAfter. -->
                <AdSlot
                  v-if="tabletUp && index === 23 - (pin ? 1 : 0)"
                  unit="box"
                  class="col-span-full"
                />
              </template>

              <ShimmerCard v-for="n in shimmerCards" :key="`shimmer-${n}`" />
            </div>

            <template v-else-if="view === 'list'">
              <!-- Each reply under the tweet it answers. -->
              <template v-if="tab === 'replies'">
                <template v-for="(item, index) in feed" :key="item.id">
                  <FeedReply :reply="item" :handle="profile.handle" />

                  <AdSlot v-if="adAfter(index)" :unit="tabletUp ? 'box' : 'small'" />
                </template>
              </template>

              <template v-else>
                <template v-for="(group, index) in feedGroups" :key="group[0].id">
                  <FeedThread v-if="group.length > 1" :parts="group" />

                  <BaseTweet
                    v-else
                    :tweet="group[0].retweeted ?? group[0]"
                    :variant="group[0].retweeted ? 'repost' : 'own'"
                  />

                  <!-- An ad among the tweets: see adAfter. -->
                  <AdSlot v-if="adAfter(index)" :unit="tabletUp ? 'box' : 'small'" />
                </template>
              </template>

              <!-- The tweets on their way: a screenful for a first page, the
                   next one for each page after it. -->
              <ShimmerFeed v-if="firstPageLoading || loadingMore[tab]" :more="!firstPageLoading" />
            </template>

          <!-- Watched by the observer above: in reach means fetch the next page.
               What is on its way shows above it, in the shimmer; here it is
               only said, for screen readers. `relative` keeps the sr-only label
               inside the column. Without it the label is positioned against
               the page, lands thousands of pixels down, and makes the whole
               page scroll while loading. -->
          <div
            ref="sentinel"
            role="status"
            class="relative flex justify-center"
          >
            <span v-if="firstPageLoading || loadingMore[tab]" class="sr-only">
              {{ loadingLabel }}
            </span>

            <p v-else-if="loadMoreFailed[tab] && !firstPageFailed" class="text-sm text-muted">
              Couldn’t load more tweets.
              <ULink class="text-primary underline" @click="tryMoreAgain">
                Try again
              </ULink>
            </p>
          </div>
          </template>
        </div>
      </div>

      <!-- A phone's banner at the foot of the screen, where there is a
           profile to show. One for each account opened. -->
      <AdBar v-if="!tabletUp" :key="username" v-model:up="adBar" />
    </div>
  </UContainer>
</template>
