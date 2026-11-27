import { stylingBag } from './bag.js';
import { RunwaySection } from './runway-element.js';

stylingBag.init();

if (!customElements.get('runway-section')) {
  customElements.define('runway-section', RunwaySection);
}
