<!--
  A list with nothing in it yet (Targets, Bookmarks): a picture over the
  page's two lines. In the middle of the screen, as the 404 page is: the room
  left under it matches the header above it.

  The picture is the logo's eyes in a wink, one open and one shut, unless the
  page brings its own (`picture`), as Bookmarks does.
-->
<template>
  <div class="flex-1 flex flex-col items-center justify-center gap-y-9 pb-(--ui-header-height) text-center">
    <slot name="picture">
      <!-- The field's own eyes (BaseLeftEye, BaseRightEye) at the logo's
           spacing. The shut one is the same shape pressed almost flat, low
           in its place, where the lids would meet. -->
      <div class="relative w-42 h-11" aria-hidden="true">
        <BaseLeftEye
          preserveAspectRatio="none"
          class="absolute top-0 left-0 w-[34.22%] h-full"
        />
        <BaseRightEye
          preserveAspectRatio="none"
          class="absolute bottom-[18%] right-0 w-[34.22%] h-[16%]"
        />
      </div>
    </slot>

    <div class="flex flex-col items-center gap-y-1">
      <p>
        <slot />
      </p>
      <p class="text-sm text-muted">
        <slot name="hint" />
      </p>
    </div>
  </div>
</template>
