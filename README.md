# ðŸŽ¬ AssBox

> **Your personal movie & TV tracking platform.**

AssBox is a modern full-stack web application for discovering, tracking, and organizing movies and TV shows in one place.

Instead of keeping your watch history, favorites, watchlist, and currently watching titles across different platforms, AssBox brings everything together into a single personalized library.

The project is designed with a modern, responsive interface, dynamic movie/show data, personalized user libraries, statistics, and recommendation-focused features.

---

## âœ¨ Features

### ðŸŽ¥ Discover Movies & TV Shows

Explore movies and TV shows using rich metadata such as:

- Posters
- Backdrops
- Genres
- Languages
- Countries
- Release dates
- Ratings
- Cast
- Overview/description
- Popularity
- Trending information

AssBox uses movie and TV metadata APIs to provide up-to-date entertainment information.

---

### ðŸ“š Personal Library

Keep your entire entertainment library organized.

Users can manage titles using different categories and statuses, including:

- â¤ï¸ Favorites
- ðŸ‘€ Watching
- âœ… Watched
- ðŸ“Œ Watchlist
- ðŸ“š Library
- â³ Planned to Watch

This makes it easy to remember what you have already watched and what you want to watch next.

---

### â­ Favorite Actors

Save your favorite actors and use them as part of your personalized experience.

Favorite actors can help AssBox understand your entertainment preferences and improve future recommendations.

---

### ðŸ“Š Stats & Insights

AssBox can analyze your viewing activity and present useful statistics.

Examples include:

- Total movies watched
- Total TV shows watched
- Watching activity
- Favorite genres
- Favorite languages
- Most-watched categories
- Viewing trends
- Favorite actors
- Watchlist size
- Library statistics

The goal is to turn your watch history into useful insights rather than just storing a list of titles.

---

### ðŸ¤– Personalized Recommendations

AssBox is designed to provide personalized recommendations based on your activity and preferences.

The recommendation system can consider signals such as:

- Favorite movies
- Favorite TV shows
- Watched titles
- Watchlist
- Currently watching titles
- Favorite actors
- Favorite genres
- Preferred languages
- Viewing history
- User activity

The long-term goal is to provide recommendations that feel more personal than simple global "trending" lists.

---

### ðŸ”Ž Advanced Discovery

AssBox supports filtering and discovery based on different attributes.

Potential filters include:

- Language
- Country
- Genre
- Keywords
- Release date
- Rating
- Popularity
- Movie/TV type

This allows users to discover content based on exactly what they want to watch.

---

### ðŸŽ¨ Dynamic UI

AssBox uses a modern entertainment-focused interface designed around visual content.

The UI can dynamically adapt to movie and TV artwork, creating a more immersive experience.

Key visual concepts include:

- Dynamic backgrounds
- Hero artwork
- Smooth gradients
- Glass/liquid-glass inspired components
- Responsive layouts
- Modern cards
- Smooth transitions
- Dark entertainment-focused UI
- Mobile-friendly navigation

---

### ðŸ“± Responsive Design

AssBox is designed to work across different screen sizes.

The interface adapts to:

- Desktop
- Laptop
- Tablet
- Mobile

The goal is to keep the core experience fast and usable regardless of the device.

---

### âš¡ Performance

Performance is an important part of AssBox.

The project focuses on:

- Fast page loading
- API efficiency
- Caching
- Optimized images
- Lazy loading
- Responsive UI
- Minimal unnecessary requests
- Efficient database queries

AssBox has also been tested under concurrent request loads to identify performance bottlenecks.

---

### ðŸ” User Data

User-specific AssBox data is stored in a database and accessed through application APIs.

Depending on the implementation, user data may include:

```text
User
 â”œâ”€â”€ Favorites
 â”œâ”€â”€ Favorite Actors
 â”œâ”€â”€ Watched
 â”œâ”€â”€ Watching
 â”œâ”€â”€ Watchlist
 â”œâ”€â”€ Library
 â”œâ”€â”€ Planned Titles
 â””â”€â”€ Statistics
```

Sensitive credentials and API keys should never be committed to the repository.

---

# ðŸ—ï¸ Architecture

AssBox follows a modern full-stack architecture.

```text
                    â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
                    â”‚      User        â”‚
                    â””â”€â”€â”€â”€â”€â”€â”€â”€â”¬â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
                             â”‚
                             â–¼
                    â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
                    â”‚   AssBox UI    â”‚
                    â”‚ React / Next.js  â”‚
                    â””â”€â”€â”€â”€â”€â”€â”€â”€â”¬â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
                             â”‚
              â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”´â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
              â”‚                             â”‚
              â–¼                             â–¼
      â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”          â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
      â”‚ Application API  â”‚          â”‚ Movie/TV API     â”‚
      â””â”€â”€â”€â”€â”€â”€â”€â”€â”¬â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜          â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
               â”‚
               â–¼
      â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
      â”‚    Database      â”‚
      â”‚     Supabase     â”‚
      â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
               â”‚
               â–¼
      â”Œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”
      â”‚ User Watch Data  â”‚
      â””â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”˜
```

---

# ðŸ§° Technology Stack

The exact stack can evolve as AssBox develops, but the project is built around modern full-stack technologies.

### Frontend

- React
- Next.js
- JavaScript / TypeScript
- HTML
- CSS
- Responsive UI components

### Backend

- Next.js API routes / server-side functionality
- REST-style APIs
- Server-side data processing

### Database

- Supabase
- PostgreSQL

### External Data

AssBox uses external movie and TV metadata services to retrieve information about entertainment content.

Examples of data include:

- Movies
- TV shows
- Actors
- Genres
- Images
- Ratings
- Release information

### Deployment

The application can be deployed using modern cloud platforms such as:

- Vercel
- Other Node.js-compatible hosting platforms

---

# ðŸ“ Project Structure

A typical AssBox structure may look like this:

```text
AssBox/
â”‚
â”œâ”€â”€ public/
â”‚   â”œâ”€â”€ icons/
â”‚   â”œâ”€â”€ images/
â”‚   â””â”€â”€ assets/
â”‚
â”œâ”€â”€ src/
â”‚   â”œâ”€â”€ components/
â”‚   â”œâ”€â”€ pages/
â”‚   â”œâ”€â”€ app/
â”‚   â”œâ”€â”€ hooks/
â”‚   â”œâ”€â”€ lib/
â”‚   â”œâ”€â”€ services/
â”‚   â”œâ”€â”€ utils/
â”‚   â””â”€â”€ styles/
â”‚
â”œâ”€â”€ api/
â”‚
â”œâ”€â”€ database/
â”‚
â”œâ”€â”€ .env.example
â”œâ”€â”€ .gitignore
â”œâ”€â”€ package.json
â”œâ”€â”€ README.md
â””â”€â”€ ...
```

> The exact structure may differ depending on the current AssBox version.

---

# ðŸš€ Getting Started

## Prerequisites

Before running AssBox locally, make sure you have:

- Node.js
- npm or another compatible package manager
- Git
- A Supabase project
- Required API keys

Check your Node.js installation:

```bash
node --version
```

Check npm:

```bash
npm --version
```

---

## ðŸ“¥ Installation

Clone the repository:

```bash
git clone https://github.com/YOUR_USERNAME/YOUR_AssBox_REPOSITORY.git
```

Enter the project directory:

```bash
cd AssBox
```

Install dependencies:

```bash
npm install
```

---

# ðŸ”‘ Environment Variables

Create a `.env.local` file in the project root.

Example:

```env
NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key

TMDB_API_KEY=your_tmdb_api_key
```

Additional environment variables may be required depending on the current implementation.

### âš ï¸ Important

Never commit your real environment variables.

Do **not** upload:

```text
.env
.env.local
.env.production
```

to GitHub.

Instead, provide a safe template:

```text
.env.example
```

Example:

```env
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
TMDB_API_KEY=
```

---

# â–¶ï¸ Running the Development Server

Start the development server:

```bash
npm run dev
```

Then open the local development URL shown by the terminal.

For most Next.js applications, this will be:

```text
http://localhost:3000
```

---

# ðŸ­ Production Build

Create a production build:

```bash
npm run build
```

Start the production server:

```bash
npm start
```

---

# ðŸ—„ï¸ Database

AssBox uses a relational database for user and application data.

A simplified model looks like:

```text
users
 â”‚
 â”œâ”€â”€ favorites
 â”‚
 â”œâ”€â”€ favorite_actors
 â”‚
 â”œâ”€â”€ watched
 â”‚
 â”œâ”€â”€ watching
 â”‚
 â”œâ”€â”€ watchlist
 â”‚
 â”œâ”€â”€ library
 â”‚
 â””â”€â”€ planned
```

Movie and TV metadata can be stored or referenced using external content IDs.

This makes it possible to connect a user's personal activity with external movie/TV metadata.

---

# ðŸ”„ Data Flow

When a user interacts with AssBox, the application follows a general flow like:

```text
User Action
     â”‚
     â–¼
Frontend
     â”‚
     â–¼
Application API
     â”‚
     â”œâ”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â–º External Movie API
     â”‚
     â–¼
Database
     â”‚
     â–¼
Updated User Library
     â”‚
     â–¼
Frontend UI
```

For example, when a user marks a title as watched:

```text
User clicks "Watched"
        â†“
AssBox sends request
        â†“
API validates request
        â†“
Database updates user library
        â†“
Statistics are updated
        â†“
UI reflects new state
```

---

# ðŸ§  Recommendation System

One of the long-term goals of AssBox is a personalized recommendation engine.

Instead of relying only on global popularity, recommendations can combine multiple signals.

### Example

```text
User Profile
     â”‚
     â”œâ”€â”€ Favorite Actors
     â”œâ”€â”€ Watched Titles
     â”œâ”€â”€ Favorite Titles
     â”œâ”€â”€ Watchlist
     â”œâ”€â”€ Genres
     â”œâ”€â”€ Languages
     â””â”€â”€ Viewing History
             â”‚
             â–¼
      Recommendation Engine
             â”‚
             â–¼
      Candidate Titles
             â”‚
             â–¼
      Ranking / Filtering
             â”‚
             â–¼
    Personalized Results
```

Future versions can improve this system using machine learning and AI-based recommendation techniques.

---

# ðŸ› ï¸ Admin System

AssBox can include an administrative dashboard for managing application content.

Possible administrative features include:

- Dashboard
- User management
- Content management
- Section management
- Homepage management
- Analytics
- Database tools
- API configuration
- Recommendation configuration

---

## ðŸ§© Dynamic Homepage Sections

The homepage can be designed around configurable sections.

For example:

```text
Home
â”‚
â”œâ”€â”€ Trending
â”œâ”€â”€ Popular Movies
â”œâ”€â”€ Popular TV Shows
â”œâ”€â”€ Korean Movies
â”œâ”€â”€ Pakistani Movies
â”œâ”€â”€ Action
â”œâ”€â”€ Comedy
â”œâ”€â”€ Recently Released
â””â”€â”€ Custom Section
```

Administrators can create sections based on filters such as:

- Language
- Country
- Genre
- Keywords
- Rating
- Release period
- Popularity
- Content type

This allows the homepage to change without manually rebuilding the frontend.

---

# ðŸ”Œ API Integration

AssBox separates external content data from user-specific data.

### External Content API

Used for:

```text
Movies
TV Shows
Actors
Genres
Images
Ratings
Release information
```

### AssBox API

Used for:

```text
User favorites
Watch history
Watchlist
Watching status
Library
Statistics
Preferences
```

This separation makes the application easier to maintain and expand.

---

# ðŸ“Š Example User Workflow

A typical user journey:

```text
1. Open AssBox
        â†“
2. Discover a movie
        â†“
3. Open movie details
        â†“
4. Add movie to Watchlist
        â†“
5. Watch the movie
        â†“
6. Mark it as Watched
        â†“
7. AssBox updates statistics
        â†“
8. Recommendation system learns from activity
        â†“
9. User receives more personalized recommendations
```

---

# ðŸŽ¯ Project Goals

AssBox is being developed with several major goals:

### 1. Personal Entertainment Library

Create one place for users to manage their entire movie and TV collection.

### 2. Better Discovery

Help users find content based on their actual interests.

### 3. Personalization

Move beyond generic trending lists and provide recommendations based on individual activity.

### 4. Useful Statistics

Turn viewing history into meaningful insights.

### 5. Modern Experience

Provide a fast, visually polished interface comparable to modern entertainment applications.

### 6. Extensibility

Build the application in a way that allows future AI and recommendation features to be added without rebuilding the entire system.

---

# ðŸ”® Future Plans

Potential future improvements include:

- ðŸ¤– AI-powered recommendations
- ðŸ§  Machine-learning recommendation models
- ðŸ’¬ AI AssBox assistant
- ðŸŽ™ï¸ Voice-controlled AssBox
- ðŸ”— AssBox MCP integration
- ðŸ“± Improved PWA support
- ðŸ“² Better mobile experience
- ðŸ”” Watch reminders
- ðŸ“… Release notifications
- ðŸ‘¥ Social features
- ðŸ“ Personal reviews
- â­ Custom ratings
- ðŸŽ¯ More advanced recommendation filters
- ðŸ“ˆ Advanced analytics
- ðŸŽ¨ More dynamic themes
- âš¡ Improved caching and performance
- ðŸŒ More streaming-service availability information

---

# ðŸ” Security

Security is an important part of the project.

Never expose:

- Database service-role keys
- Private API keys
- Authentication secrets
- OAuth secrets
- Access tokens
- Private environment variables

Use environment variables for sensitive configuration.

For database access, use appropriate authentication and authorization rules.

---

# ðŸ§ª Testing

Before deploying changes, it is recommended to test:

### UI

- Desktop
- Tablet
- Mobile
- Different browsers

### User Features

- Adding favorites
- Removing favorites
- Adding watchlist items
- Marking titles as watched
- Changing watching status
- Viewing statistics

### API

- Authentication
- Authorization
- Database requests
- External API requests
- Error handling

### Performance

Test important pages and APIs under realistic traffic conditions.

---

# ðŸš€ Deployment

AssBox can be deployed to a modern cloud hosting platform.

A typical deployment process:

```text
GitHub Repository
       â”‚
       â–¼
Cloud Deployment Platform
       â”‚
       â–¼
Production Build
       â”‚
       â–¼
AssBox
```

Before deploying, configure all required environment variables in the hosting platform.

---

# ðŸŒ Live Project

**AssBox:**  
https://AssBoxapp.vercel.app/

The live deployment may change as the project evolves.

---

# ðŸ¤ Contributing

Contributions, ideas, and improvements are welcome.

### Basic workflow

Fork the repository:

```bash
git clone YOUR_FORK_URL
```

Create a branch:

```bash
git checkout -b feature/your-feature
```

Make your changes.

Commit:

```bash
git add .
git commit -m "Add your feature"
```

Push:

```bash
git push origin feature/your-feature
```

Then open a Pull Request.

---

# ðŸ› Reporting Issues

If you find a bug, please provide:

- Description of the issue
- Steps to reproduce
- Expected behavior
- Actual behavior
- Browser/device
- Screenshots if useful
- Relevant console errors

This makes debugging much easier.

---

# ðŸ“œ License

Add the project's chosen license here.

For example:

```text
MIT License
```

If the repository is not intended to be open source, replace this section with the appropriate usage and ownership terms.

---

# ðŸ‘¨â€ðŸ’» Developer

**Mursal Hayat**

Full-Stack Developer  
AI-Native Developer / Agentic Coder

AssBox is a personal full-stack project focused on entertainment discovery, personalization, data-driven recommendations, and modern web application development.

---

# â­ Support

If you find AssBox useful or interesting, consider giving the repository a â­ on GitHub.

---

## ðŸ“Œ Project Status

**Status:** ðŸš§ Active Development

AssBox is continuously evolving. Features, architecture, APIs, and UI components may change as development continues.

---

## ðŸ’¡ Vision

> **Watch less searching. Watch more of what you love.**

AssBox aims to become a personalized entertainment companion that understands what users watch, what they like, and what they may want to watch next.

Instead of simply being another movie database, the long-term vision is to build a **personal entertainment system** around the user's own viewing history and preferences.

---

**Built with â¤ï¸ by Mursal Hayat**


## Current AssBox stack and Manus MCP deployment

The current source is a React/Vite/TypeScript application with pnpm, Supabase Auth/Postgres, TMDB, and a separate official-SDK Streamable HTTP MCP server. The project-level [`opencode.json`](opencode.json) connects that server to OpenCode; see the OpenCode section in [docs/MCP_SETUP.md](docs/MCP_SETUP.md#opencode) for the one-time Supabase OAuth client setup. See [docs/mcp-server.md](docs/mcp-server.md) for actual setup, local test/Inspector instructions, protected runtime configuration, OAuth/client onboarding, Manus hosting routes, and release blockers. See [docs/mcp-auth-references.md](docs/mcp-auth-references.md) for official OAuth references and the reviewed RLS policy issue.
