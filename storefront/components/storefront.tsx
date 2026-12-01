'use client';
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, MotionConfig, motion, useScroll, useSpring, useTransform, type Variants } from "motion/react";
import {useDialog} from "@shared/use-dialog";
import {eatDate,type Product,type RecordRow} from "@shared/domain";
import {storefrontPath} from "@/lib/urls";
import {catalogueBlends,catalogueChoices,requestLines,type CartItem} from "@/lib/catalogue";

type Blend = "GLT" | "GOT";

type CustomerDetails = {
  name: string;
  phone: string;
  location: string;
  notes: string;
};


function ArrowIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M5 12h14M14 6l6 6-6 6" />
    </svg>
  );
}

function BagIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6.8 8h10.4l1 12H5.8l1-12Z" />
      <path d="M9 9V6a3 3 0 0 1 6 0v3" />
    </svg>
  );
}

const ease = [0.22, 1, 0.36, 1] as const;
/** Children with `variants={rise}` fade up one after another. */
const stagger: Variants = { hidden: {}, show: { transition: { staggerChildren: 0.12, delayChildren: 0.1 } } };
const rise: Variants = { hidden: { opacity: 0, y: 28 }, show: { opacity: 1, y: 0, transition: { duration: 0.8, ease } } };
const lineUp: Variants = { hidden: { y: "110%" }, show: { y: "0%", transition: { duration: 1, ease } } };
const inView = { initial: "hidden", whileInView: "show", viewport: { once: true, amount: 0.25 } } as const;

/** Fades its content up the first time it scrolls into view. */
function Reveal({ children, className, delay = 0 }: { children: ReactNode; className?: string; delay?: number }) {
  return (
    <motion.div className={className} initial={{ opacity: 0, y: 36 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.2 }} transition={{ duration: 0.9, ease, delay }}>
      {children}
    </motion.div>
  );
}

/**
 * A photo that unveils upwards and settles from a slight zoom. Its container carries `{...inView}`:
 * the browser does not report a fully clipped element as in view, so the photo cannot trigger itself.
 */
const unveil: Variants = { hidden: { clipPath: "inset(100% 0 0 0)", scale: 1.18 }, show: { clipPath: "inset(0% 0 0 0)", scale: 1, transition: { duration: 1.3, ease } } };
function RevealImage({ src, alt }: { src: string; alt: string }) {
  return <motion.img src={src} alt={alt} variants={unveil} />;
}

function LeafMark({ light = false }: { light?: boolean }) {
  return (
    <span className={`leaf-mark ${light ? "light" : ""}`} aria-hidden="true">
      <span />
      <span />
      <span />
    </span>
  );
}

export default function Storefront() {
  const [menuOpen, setMenuOpen] = useState(false);
  const [products,setProducts]=useState<Product[]>([]),[bundles,setBundles]=useState<RecordRow[]>([]),[catalogueError,setCatalogueError]=useState(''),[loading,setLoading]=useState(true),[submitting,setSubmitting]=useState(false),[reference,setReference]=useState(''),[deliveryDate,setDeliveryDate]=useState(eatDate()),[requestKey,setRequestKey]=useState(()=>crypto.randomUUID());
  const loadCatalogue=useCallback(async(quiet=false)=>{if(!quiet)setLoading(true);setCatalogueError('');try{const response=await fetch(storefrontPath('api/catalogue'),{cache:'no-store'});const result=await response.json();if(!response.ok)throw Error(result.error);setProducts(result.products);setBundles(result.bundles);}catch(error){setCatalogueError((error as Error).message);}finally{setLoading(false);}},[]);
  useEffect(()=>{void loadCatalogue();const refresh=()=>{if(document.visibilityState==='visible')void loadCatalogue(true);};const timer=window.setInterval(refresh,30000);window.addEventListener('focus',refresh);document.addEventListener('visibilitychange',refresh);return()=>{window.clearInterval(timer);window.removeEventListener('focus',refresh);document.removeEventListener('visibilitychange',refresh);};},[loadCatalogue]);
  const blends=catalogueBlends(products);
  const { scrollY, scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 30, restDelta: 0.001 });
  const heroImageY = useTransform(scrollY, [0, 900], [0, 140]);
  const [cartOpen, setCartOpen] = useState(false);
  const [cart, setCart] = useState<CartItem[]>([]);
  const [customer, setCustomer] = useState<CustomerDetails>({
    name: "",
    phone: "",
    location: "",
    notes: "",
  });
  const [detailsError, setDetailsError] = useState("");
  const [selectedSizes, setSelectedSizes] = useState<Record<Blend, number>>({
    GLT: 0,
    GOT: 0,
  });

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const cartTotal = cart.reduce((sum, item) => sum + item.price * item.quantity, 0);

  const closeCart=useCallback(()=>{if(!submitting)setCartOpen(false);},[submitting]);
  useDialog(cartOpen,closeCart);
  function addToCart(blend:Blend){
    const choices=catalogueChoices(products,bundles,blend);const choice=choices[selectedSizes[blend]]||choices[0];if(!choice)return;
    if(reference){setReference('');setRequestKey(crypto.randomUUID());}
    setCart(current=>{const match=current.find(item=>item.key===choice.key);return match?current.map(item=>item.key===choice.key?{...item,quantity:item.quantity+1}:item):[...current,{...choice,blend,size:choice.label,quantity:1}];});setCartOpen(true);setDetailsError('');
  }

  function changeQuantity(index: number, amount: number) {
    setCart((current) =>
      current
        .map((item, i) =>
          i === index ? { ...item, quantity: Math.max(0, item.quantity + amount) } : item,
        )
        .filter((item) => item.quantity > 0),
    );
  }

  function scrollToShop() {
    document.getElementById("shop")?.scrollIntoView({ behavior: "smooth" });
  }

  function updateCustomer(field: keyof CustomerDetails, value: string) {
    setCustomer((current) => ({ ...current, [field]: value }));
    if (detailsError) setDetailsError("");
  }

  async function submitOrder(){
    if(submitting)return;setDetailsError('');
    const phone=customer.phone.replace(/\D/g,'');
    if(customer.name.trim().length<2||customer.name.length>120||! /^[+\d\s().-]+$/.test(customer.phone)||! /^(?:0[17]\d{8}|254[17]\d{8})$/.test(phone)||customer.location.trim().length<2||customer.location.length>500||customer.notes.length>2000){setDetailsError('Enter your name, a valid Kenyan mobile number and delivery address.');return;}
    if(!/^\d{4}-\d{2}-\d{2}$/.test(deliveryDate)||deliveryDate<eatDate()||deliveryDate>eatDate(new Date(Date.now()+60*86400000))){setDetailsError('Choose a delivery date within the next 60 days.');return;}
    setSubmitting(true);try{const response=await fetch(storefrontPath('api/requests'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({customer_name:customer.name.trim(),phone,location:customer.location.trim(),notes:customer.notes.trim(),delivery_date:deliveryDate,idempotency_key:requestKey,lines:requestLines(cart)})});const result=await response.json();if(!response.ok)throw Error(result.error);setReference(result.reference);setCart([]);}catch(error){setDetailsError((error as Error).message);}finally{setSubmitting(false);}
  }

  return (
    <MotionConfig reducedMotion="user">
    <main>
      <motion.div className="scroll-progress" style={{ scaleX: progress }} aria-hidden="true" />
      <motion.header className="site-header" initial={{ opacity: 0, y: -24 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.8, ease }}>
        <button
          className="menu-button"
          onClick={() => setMenuOpen(!menuOpen)}
          aria-label="Toggle menu"
          aria-expanded={menuOpen}
        >
          <span />
          <span />
        </button>
        <a className="wordmark" href="#top" aria-label="Kinga Asili home">
          <LeafMark />
          <span>Kinga Asili</span>
          <small>Nature in every pour</small>
        </a>
        <div className="header-actions">
          <motion.button className="cart-button" onClick={() => setCartOpen(true)} whileTap={{ scale: 0.94 }}>
            <BagIcon />
            <span>Bag</span>
            <motion.b key={cartCount} initial={{ scale: cartCount ? 1.7 : 1 }} animate={{ scale: 1 }} transition={{ type: "spring", stiffness: 500, damping: 15 }}>{cartCount}</motion.b>
          </motion.button>
        </div>
        <nav className={menuOpen ? "nav open" : "nav"}>
          <a href="#story" onClick={() => setMenuOpen(false)}>
            Our story
          </a>
          <a href="#shop" onClick={() => setMenuOpen(false)}>
            Shop blends
          </a>
          <a href="#ritual" onClick={() => setMenuOpen(false)}>
            The ritual
          </a>
          <a href="#contact" onClick={() => setMenuOpen(false)}>
            Contact
          </a>
        </nav>
      </motion.header>

      <section className="hero" id="top">
        <motion.div className="hero-copy" variants={stagger} initial="hidden" animate="show">
          <motion.p className="eyebrow" variants={rise}>Cold-pressed in Nairobi</motion.p>
          <motion.h1 variants={stagger}>
            <span className="line-mask"><motion.span variants={lineUp}>Care for your</motion.span></span>
            <span className="line-mask"><motion.span variants={lineUp}>everyday <em>self.</em></motion.span></span>
          </motion.h1>
          <motion.p className="hero-intro" variants={rise}>
            Vibrant ginger, sun-bright citrus and golden turmeric—thoughtfully blended into a small,
            powerful daily ritual.
          </motion.p>
          <motion.button className="text-link" onClick={scrollToShop} variants={rise}>
            Find your blend <ArrowIcon />
          </motion.button>
        </motion.div>
        <motion.div className="hero-visual" initial={{ clipPath: "inset(0 0 0 100%)" }} animate={{ clipPath: "inset(0 0 0 0%)" }} transition={{ duration: 1.4, ease, delay: 0.2 }}>
          <motion.img
            src="https://images.unsplash.com/photo-1606486746458-e44951581ade?crop=entropy&cs=tinysrgb&fit=crop&fm=jpg&q=85&w=1600"
            alt="Fresh lemon and ginger ingredients arranged on a wooden board"
            style={{ y: heroImageY }}
            initial={{ scale: 1.3 }}
            animate={{ scale: 1.12 }}
            transition={{ duration: 2, ease }}
          />
          <div className="sun-orbit" />
          <p className="photo-note">Ginger / citrus / turmeric</p>
        </motion.div>
        <motion.div className="hero-stamp" initial={{ scale: 0, rotate: -80 }} animate={{ scale: 1, rotate: -9 }} whileHover={{ rotate: 6, scale: 1.06 }} transition={{ type: "spring", stiffness: 160, damping: 14, delay: 1.1 }}>
          <span>100%</span>
          <small>natural ingredients</small>
        </motion.div>
      </section>

      <div className="marquee" aria-hidden="true">
        <div>
          <span>NO PRESERVATIVES</span>
          <i>✦</i>
          <span>MADE IN NAIROBI</span>
          <i>✦</i>
          <span>COLD-PRESSED</span>
          <i>✦</i>
          <span>SMALL-BATCH CARE</span>
          <i>✦</i>
          <span>NO PRESERVATIVES</span>
        </div>
      </div>

      <section className="story" id="story">
        <Reveal><p className="section-number">01 / OUR PHILOSOPHY</p></Reveal>
        <Reveal className="story-heading" delay={0.1}>
          <LeafMark />
          <h2>
            Wellness isn’t a grand gesture.
            <br />
            It’s what you choose, <em>every day.</em>
          </h2>
        </Reveal>
        <div className="story-grid">
          <motion.figure {...inView}>
            <RevealImage
              src="https://images.unsplash.com/photo-1631029098074-be99eb2b425c?crop=entropy&cs=tinysrgb&fit=crop&fm=jpg&q=85&w=1000"
              alt="A golden citrus drink in a clear glass"
            />
          </motion.figure>
          <motion.div variants={stagger} {...inView}>
            <motion.p variants={rise}>
              Kinga Asili means “protect nature.” For us, that begins with protecting your own
              nature—the energy, ease and balance that carries you through each day.
            </motion.p>
            <motion.p variants={rise}>
              We press familiar ingredients with care, keeping every blend honest, fresh and close
              to its source. Nothing complicated. Nothing hidden.
            </motion.p>
            <motion.a href="#ritual" className="text-link" variants={rise}>
              Why cold-pressed? <ArrowIcon />
            </motion.a>
          </motion.div>
        </div>
      </section>

      <section className="shop" id="shop">
        <Reveal className="shop-heading">
          <div>
            <p className="section-number">02 / THE BLENDS</p>
            <h2>Pick your daily ritual.</h2>
          </div>
          <p>Choose your blend, bottle size or an available pack.</p>
        </Reveal>
        {catalogueError&&<div className="catalogue-message" role="alert">{catalogueError} <button onClick={()=>void loadCatalogue()}>Retry</button> <a href="https://wa.me/254712866898">Contact Kinga</a></div>}
        {!loading&&!catalogueError&&!blends.length&&<p className="catalogue-message">Our catalogue is being prepared. Please check back soon or contact Kinga.</p>}
        <div className="product-grid">
          {blends.map((blend, blendIndex) => {
            const sizes=catalogueChoices(products,bundles,blend.id);
            const selected = sizes[selectedSizes[blend.id]]||sizes[0];
            const product=blend.variants.find(variant=>variant.id===selected?.product_id)||blend.variants[0];
            return (
              <motion.article className="product-card" key={blend.id} initial={{ opacity: 0, y: 60 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, amount: 0.15 }} transition={{ duration: 0.9, ease, delay: blendIndex * 0.15 }}>
                <div className="product-image">
                  <AnimatePresence initial={false}>
                    <motion.img key={`backdrop-${product.image}`} className="product-backdrop" src={product.image} alt="" aria-hidden="true" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.5 }} />
                    <motion.img key={`photo-${product.image}`} className="product-photo" src={product.image} alt={product.name} initial={{ opacity: 0, scale: 0.94, y: 16 }} animate={{ opacity: 1, scale: 1, y: 0 }} exit={{ opacity: 0, scale: 1.03 }} transition={{ duration: 0.55, ease }} />
                  </AnimatePresence>
                  <span className="product-index">0{blendIndex + 1}</span>
                </div>
                <div className="product-info">
                  <p className="product-note">{product.note}</p>
                  <h3>{blend.id}</h3>
                  <p className="ingredients">{product.name}</p>
                  <p className="description">{product.description}</p>
                  <div className="size-picker">
                    {sizes.map((size, index) => (
                      <button
                        key={size.label}
                        className={(sizes[selectedSizes[blend.id]] ? selectedSizes[blend.id] : 0) === index ? "selected" : ""}
                        onClick={() =>
                          setSelectedSizes((current) => ({
                            ...current,
                            [blend.id]: index,
                          }))
                        }
                      >
                        {(sizes[selectedSizes[blend.id]] ? selectedSizes[blend.id] : 0) === index && <motion.i className="size-highlight" layoutId={`size-${blend.id}`} transition={{ type: "spring", stiffness: 420, damping: 36 }} aria-hidden="true" />}
                        <span>{size.label}</span>
                        <small>{size.sub}</small>
                      </button>
                    ))}
                  </div>
                  <motion.button className="add-button" disabled={!selected||loading} onClick={() => addToCart(blend.id)} whileTap={{ scale: 0.97 }}>
                    <span>{loading?"Loading…":selected?"Add to bag":"Currently unavailable"}</span>
                    <b>{selected?`KES ${selected.price.toLocaleString()}`:""}</b>
                    <ArrowIcon />
                  </motion.button>
                </div>
              </motion.article>
            );
          })}
        </div>
      </section>

      <section className="ritual" id="ritual">
        <motion.div className="ritual-image" {...inView}>
          <RevealImage
            src="https://images.unsplash.com/photo-1616442047042-f54e9f6bd435?crop=entropy&cs=tinysrgb&fit=crop&fm=jpg&q=85&w=1400"
            alt="Lemon and a natural drink on a sunlit table"
          />
          <span>From the earth, for your everyday</span>
        </motion.div>
        <motion.div className="ritual-copy" variants={stagger} {...inView}>
          <motion.p className="section-number" variants={rise}>03 / MAKE IT A RITUAL</motion.p>
          <motion.h2 variants={rise}>
            Small pour.
            <br />
            Big intention.
          </motion.h2>
          <motion.p variants={rise}>
            Shake well. Pour cold. Take a breath. Our blends are made to slip into the life you
            already live—before the commute, after a workout, or whenever you need a bright little
            reset.
          </motion.p>
          <motion.div className="ritual-steps" variants={stagger}>
            <motion.div variants={rise}>
              <b>01</b>
              <span>Keep chilled</span>
            </motion.div>
            <motion.div variants={rise}>
              <b>02</b>
              <span>Shake it up</span>
            </motion.div>
            <motion.div variants={rise}>
              <b>03</b>
              <span>Pour & pause</span>
            </motion.div>
          </motion.div>
        </motion.div>
      </section>

      <section className="order-banner" id="contact">
        <Reveal>
          <LeafMark light />
          <p className="eyebrow">Personal ordering, just as it should be</p>
          <h2>
            Let’s prepare
            <br />
            your next pour.
          </h2>
        </Reveal>
        <Reveal delay={0.15}>
          <p>
            Choose your blend, size and quantity, then send a request. We’ll confirm availability, delivery fees and payment details.
          </p>
          <motion.button className="light-button" onClick={scrollToShop} whileHover={{ x: 6 }} whileTap={{ scale: 0.97 }}>
            Shop the blends <ArrowIcon />
          </motion.button>
        </Reveal>
      </section>

      <footer>
        <div className="footer-brand">
          <a className="wordmark light-wordmark" href="#top">
            <LeafMark light />
            <span>Kinga Asili</span>
            <small>Nature in every pour</small>
          </a>
          <p>The art of everyday care.</p>
        </div>
        <div className="footer-links">
          <div>
            <small>Explore</small>
            <a href="#story">Our story</a>
            <a href="#shop">Shop blends</a>
            <a href="#ritual">The ritual</a>
            <a href="/login">Staff login</a>
          </div>
          <div>
            <small>Say hello</small>
            <a href="https://www.instagram.com/kingaasili/" target="_blank" rel="noreferrer">
              Instagram
            </a>
            <a href="https://wa.me/254712866898" target="_blank" rel="noreferrer">
              Contact the team
            </a>
            <a href="https://wa.me/254712866898" target="_blank" rel="noreferrer">
              WhatsApp
            </a>
          </div>
          <div>
            <small>Made with care</small>
            <p>Nairobi, Kenya</p>
            <p>Mon–Sat, 8am–6pm</p>
          </div>
        </div>
        <div className="copyright">
          <p>© {new Date().getFullYear()} KINGA ASILI · KEEP REFRIGERATED</p>
          <p>Developed by <a href="https://www.nexuslabsstudio.com" target="_blank" rel="noreferrer">Nexus Labs Studio</a></p>
        </div>
      </footer>

      <div
        className={cartOpen ? "drawer-overlay open" : "drawer-overlay"}
        onClick={closeCart}
        aria-hidden="true"
      />
      <aside className={cartOpen ? "cart-drawer open" : "cart-drawer"} role="dialog" aria-modal={cartOpen||undefined} aria-labelledby="cart-title" aria-hidden={!cartOpen} inert={!cartOpen}>
        <div className="drawer-header">
          <div>
            <p className="section-number">YOUR ORDER</p>
            <h2 id="cart-title">Daily care, bottled.</h2>
          </div>
          <button onClick={closeCart} disabled={submitting} aria-label="Close bag">
            ×
          </button>
        </div>
        {reference?(<div className="request-confirmation" role="status"><LeafMark/><h3>Your request is with us.</h3><p>Reference <strong>{reference}</strong></p><p>The team will confirm availability, delivery fees and payment details before packing.</p><a className="text-link" href={`https://wa.me/254712866898?text=${encodeURIComponent('Hello Kinga! I am following up on request '+reference)}`} target="_blank" rel="noreferrer">Contact Kinga on WhatsApp <ArrowIcon/></a><button className="dark-button" onClick={()=>{setReference('');setRequestKey(crypto.randomUUID());setCartOpen(false);scrollToShop();}}>Keep exploring <ArrowIcon/></button></div>):cart.length === 0 ? (
          <div className="empty-cart">
            <LeafMark />
            <p>Your bag is waiting for something bright.</p>
            <button
              className="dark-button"
              onClick={() => {
                setCartOpen(false);
                scrollToShop();
              }}
            >
              Explore blends <ArrowIcon />
            </button>
          </div>
        ) : (
          <>
            <div className="cart-items">
              <AnimatePresence initial={false}>
              {cart.map((item, index) => (
                <motion.div className="cart-item" key={item.key} layout initial={{ opacity: 0, x: 40 }} animate={{ opacity: 1, x: 0, height: "auto" }} exit={{ opacity: 0, x: -40, height: 0, paddingTop: 0, paddingBottom: 0, borderBottomWidth: 0 }} transition={{ duration: 0.4, ease }} style={{ overflow: "hidden" }}>
                  {(()=>{const image=products.find(product=>product.id===item.product_id)?.image;return image
                    ?<img className="cart-photo" src={image} alt="" />
                    :<div className={`mini-bottle ${item.blend.toLowerCase()}`}><b>{item.blend}</b></div>;})()}
                  <div className="cart-item-copy">
                    <h3>{item.blend}</h3>
                    <p>{item.size}</p>
                    <div className="quantity">
                      <button disabled={submitting} aria-label={`Remove one ${item.blend} ${item.size}`} onClick={() => changeQuantity(index, -1)}>−</button>
                      <span>{item.quantity}</span>
                      <button disabled={submitting} aria-label={`Add one ${item.blend} ${item.size}`} onClick={() => changeQuantity(index, 1)}>+</button>
                    </div>
                  </div>
                  <motion.b key={item.quantity} initial={{ opacity: 0.4, y: -6 }} animate={{ opacity: 1, y: 0 }}>KES {(item.price * item.quantity).toLocaleString()}</motion.b>
                </motion.div>
              ))}
              </AnimatePresence>
              <motion.div className="customer-details" layout="position" transition={{ duration: 0.4, ease }}>
                <div className="customer-details-heading">
                  <p className="section-number">YOUR DETAILS</p>
                  <p>So we can confirm and coordinate your delivery.</p>
                </div>
                <div className="field-row">
                  <label>
                    <span>Full name *</span>
                    <input
                      type="text"
                      value={customer.name}
                      onChange={(event) => updateCustomer("name", event.target.value)}
                      maxLength={120}
                      disabled={submitting}
                      autoComplete="name"
                      placeholder="Your name"
                    />
                  </label>
                  <label>
                    <span>Phone number *</span>
                    <input
                      type="tel"
                      value={customer.phone}
                      onChange={(event) => updateCustomer("phone", event.target.value)}
                      maxLength={20}
                      disabled={submitting}
                      autoComplete="tel"
                      placeholder="+254..."
                    />
                  </label>
                </div>
                <label>
                  <span>Delivery location *</span>
                  <textarea
                    rows={3}
                    maxLength={500}
                    disabled={submitting}
                    value={customer.location}
                    onChange={(event) => updateCustomer("location", event.target.value)}
                    autoComplete="street-address"
                    placeholder="Area, estate or landmark"
                  />
                </label>
                <label>
                  <span>Order notes</span>
                  <textarea
                    maxLength={2000}
                    disabled={submitting}
                    value={customer.notes}
                    onChange={(event) => updateCustomer("notes", event.target.value)}
                    placeholder="Preferred delivery time or anything else"
                    rows={2}
                  />
                </label>
                <label><span>Preferred delivery date *</span><input type="date" min={eatDate()} max={eatDate(new Date(Date.now()+60*86400000))} value={deliveryDate} disabled={submitting} onChange={event=>setDeliveryDate(event.target.value)}/></label>
                {detailsError && (
                  <p className="details-error" role="alert">
                    {detailsError}
                  </p>
                )}
              </motion.div>
            </div>
            <div className="drawer-footer">
              <div className="total">
                <span>Estimated total</span>
                <b>KES {cartTotal.toLocaleString()}</b>
              </div>
              <p>Delivery fee confirmed separately based on your location.</p>
              <button className="whatsapp-button" disabled={submitting} onClick={()=>void submitOrder()}>
                {submitting?"Sending request…":"Send order request"} <ArrowIcon />
              </button>
            </div>
          </>
        )}
      </aside>
    </main>
    </MotionConfig>
  );
}
