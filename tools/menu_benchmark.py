"""Run against ./dev with Playwright and Chromium installed. Uses a fresh demo profile."""
import argparse
from playwright.sync_api import sync_playwright


def benchmark(page, url):
    # Count real projectM renders, including while normal quality metrics are suspended.
    def instrument(route):
        response = route.fetch()
        call = "mod._koel_projectm_render();"
        code = response.text()
        assert call in code, "Update the projectM render hook"
        route.fulfill(response=response, body=code.replace(call, call + "window.draws++;"))

    page.add_init_script("window.draws=0")
    page.route("**/js/scenes/projectm.js", instrument)
    page.goto(url.rstrip("/") + "/?demo&pi&scene=projectm&height=360")
    page.wait_for_function("window.draws > 5")

    def measure(mode):
        result = page.evaluate("""async mode => {
          const start=performance.now(), before=window.draws;
          let presses=0;
          const timer=mode==='keys' ? setInterval(()=>{
            const key=++presses%2 ? "ArrowRight" : "ArrowLeft";
            dispatchEvent(new KeyboardEvent("keydown",{key}));
          },120) : 0;
          await new Promise(resolve=>setTimeout(resolve,2300));
          clearInterval(timer);
          return {fps:(window.draws-before)*1000/(performance.now()-start),presses};
        }""", mode)
        print(f"{mode}: {result['fps']:.1f} fps, {result['presses']} presses")
        return result

    closed = measure("closed")
    for key in ["ArrowUp", "Enter", "ArrowDown", "ArrowDown", "ArrowDown"]:
        page.keyboard.press(key)
    row = page.locator("#menu .row.here").element_handle()
    assert "Visual sensitivity" in row.inner_text()
    opened = measure("open")
    keys = measure("keys")
    assert row.evaluate("r=>r===document.querySelector('#menu .row.here')")
    assert keys["presses"] >= 10
    assert "1.5×" in row.inner_text() if keys["presses"] % 2 else "1×" in row.inner_text()
    assert min(opened["fps"], keys["fps"]) >= .65 * closed["fps"], "Menu stalls rendering"


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("url")
    parser.add_argument("--chromium")
    args = parser.parse_args()
    with sync_playwright() as runtime:
        browser = runtime.chromium.launch(executable_path=args.chromium,
                                          args=["--enable-unsafe-swiftshader", "--use-angle=swiftshader"])
        benchmark(browser.new_page(viewport={"width": 960, "height": 540}), args.url)
