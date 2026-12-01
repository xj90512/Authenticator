#!/bin/bash

# Extension build script
# Syntax:
#   build.sh <platform>
# Platforms:
#   'chrome', 'firefox', 'edge', 'firefox-release', 'test', or 'prod'

PLATFORM=$1
RELEASE_BUILD=false
if [[ $PLATFORM == "prod" || $PLATFORM == "firefox-release" ]]; then
    RELEASE_BUILD=true
fi
STYLEFILES="./src/* ./src/**/* ./src/**/**/* ./src/**/**/**/* ./sass/*.scss"
set -e

if [[ $PLATFORM != "chrome" ]] && [[ $PLATFORM != "firefox" ]] && [[ $PLATFORM != "edge" ]] && [[ $PLATFORM != "prod" ]] && [[ $PLATFORM != "test" ]] && [[ $PLATFORM != "firefox-release" ]]; then
    echo "Invalid platform type. Supported platforms are 'chrome', 'firefox', 'firefox-release', 'edge', 'test', and 'prod'"
    exit 1
fi

echo "Removing old build files..."
rm -rf build js css
case "$PLATFORM" in
    prod) rm -rf release chrome firefox edge ;;
    test) rm -rf test chrome firefox ;;
    firefox-release) rm -rf firefox ;;
    *) rm -rf "$PLATFORM" ;;
esac
echo "Checking style..."
if ./node_modules/.bin/prettier --check $STYLEFILES 1> /dev/null ; then
    true
else
    ./node_modules/.bin/prettier --check $STYLEFILES --write
fi

./node_modules/.bin/eslint .

echo "Compiling..."
if [[ $PLATFORM == "firefox-release" ]]; then
    AUTHENTICATOR_FIREFOX_RELEASE=1 ./node_modules/webpack-cli/bin/cli.js --config webpack.prod.js
elif [[ $PLATFORM == "prod" ]]; then
    ./node_modules/webpack-cli/bin/cli.js --config webpack.prod.js
elif [[ $PLATFORM = "test" ]]; then
    ./node_modules/webpack-cli/bin/cli.js --config webpack.dev.js
    ./node_modules/.bin/tsc --target ES2015 --esModuleInterop --moduleResolution nodenext --module nodenext --skipLibCheck scripts/test-runner.ts scripts/test-runner-firefox.ts
else
    ./node_modules/webpack-cli/bin/cli.js
fi
if $RELEASE_BUILD; then
    ./node_modules/sass/sass.js --no-source-map sass:css
else
    ./node_modules/sass/sass.js sass:css
fi
cp ./sass/DroidSansMono.woff2 ./sass/mocha.css ./css/

if [[ $PLATFORM = "prod" ]]; then
    echo "Generating licenses file..."
    node ./scripts/generate-licenses.js \
        ./scripts/licenses-template.html \
        ./view/licenses.html
fi

postCompile () {
    mkdir $1
    cp -r js css images _locales LICENSE view $1

    if [[ $PLATFORM == "test" ]]; then
        cp manifests/manifest-$1-testing.json $1/manifest.json
    else
        cp manifests/manifest-$1.json $1/manifest.json
    fi

    if [[ $1 = "chrome" ]] || [[ $1 = "edge" ]]; then
        cp manifests/schema-chrome.json $1/schema.json
    fi

    cp manifests/manifest-pwa.json $1/manifest-pwa.json
    node scripts/configure-drive.js "$1" "$PLATFORM"

    # Release builds ship without the in-browser test runner and QR debug page.
    if $RELEASE_BUILD; then
        rm -f $1/view/test.html $1/view/qrdebug.html $1/js/qrdebug.js \
            $1/css/mocha.css
    fi
}

if [[ $PLATFORM = "prod" ]]; then
    postCompile "chrome"
    postCompile "firefox"
    postCompile "edge"
    mkdir release
    mv chrome firefox edge release
    if [[ -n "$(find release -name '*.map' -print -quit)" ]]; then
        echo "Error: source maps found in release/"
        exit 1
    fi
elif [[ $PLATFORM = "test" ]]; then
    postCompile "chrome"
    postCompile "firefox"
    mkdir test
    mv chrome firefox test
elif [[ $PLATFORM == "firefox-release" ]]; then
    postCompile firefox
else
    postCompile "$PLATFORM"
fi

echo -e "\033[0;32mDone!\033[0m"
