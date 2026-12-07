/** The meeting pages' own glyphs, made as the chrome's are (`wrap`, the 1.5 stroke), deep-imported so the chrome's whole set stays out of the page. */
import ArrowDown01Icon from '@hugeicons/core-free-icons/ArrowDown01Icon'
import ArrowLeft01Icon from '@hugeicons/core-free-icons/ArrowLeft01Icon'
import ArrowRight01Icon from '@hugeicons/core-free-icons/ArrowRight01Icon'
import Calendar03Icon from '@hugeicons/core-free-icons/Calendar03Icon'
import CallIcon from '@hugeicons/core-free-icons/CallIcon'
import Clock01Icon from '@hugeicons/core-free-icons/Clock01Icon'
import Copy01Icon from '@hugeicons/core-free-icons/Copy01Icon'
import GlobeIcon from '@hugeicons/core-free-icons/GlobeIcon'
import HourglassIcon from '@hugeicons/core-free-icons/HourglassIcon'
import Location01Icon from '@hugeicons/core-free-icons/Location01Icon'
import Tick02Icon from '@hugeicons/core-free-icons/Tick02Icon'
import Video01Icon from '@hugeicons/core-free-icons/Video01Icon'
import { wrap } from '@renderer/chrome/iconWrap'

export const Calendar = wrap(Calendar03Icon, 'Calendar')
export const Check = wrap(Tick02Icon, 'Check')
export const ChevronDown = wrap(ArrowDown01Icon, 'ChevronDown')
export const ChevronLeft = wrap(ArrowLeft01Icon, 'ChevronLeft')
export const ChevronRight = wrap(ArrowRight01Icon, 'ChevronRight')
export const Clock = wrap(Clock01Icon, 'Clock')
export const Copy = wrap(Copy01Icon, 'Copy')
export const Globe = wrap(GlobeIcon, 'Globe')
export const Hourglass = wrap(HourglassIcon, 'Hourglass')
export const MapPin = wrap(Location01Icon, 'MapPin')
export const Phone = wrap(CallIcon, 'Phone')
export const Video = wrap(Video01Icon, 'Video')
