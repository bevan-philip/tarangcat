import add from '../vendor/fraidycat/images/add.svg'
import edit from '../vendor/fraidycat/images/270f.png'
import catspace from '../vendor/fraidycat/images/catspace.webp'
import fc from '../vendor/fraidycat/images/fc.png'
import flatcat from '../vendor/fraidycat/images/flatcat-512.png'
import gear from '../vendor/fraidycat/images/gear.svg'
import globe from '../vendor/fraidycat/images/globe.svg'
import working from '../vendor/fraidycat/images/working.webp'

// The vendored images by their upstream names (upstream got the same map from Parcel's
// glob imports). Each import is the image's content-hashed URL.
export const images = { fc, '270f': edit, 'flatcat-512': flatcat }
export const svg = { globe, gear, add }
export const webp = { working, catspace }
